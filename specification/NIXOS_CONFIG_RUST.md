# Xenomai 4 (EVL) on NixOS — Declarative Setup Guide

## Overview

Xenomai 4 requires exactly two deliverables, plus a third if you're building a Rust application against it:

| Piece | Source | NixOS tool |
|---|---|---|
| EVL kernel (Dovetail + EVL core) | `linux-evl` git repo | `buildLinux` + `linuxPackagesFor` |
| `libevl` (userspace lib + utilities) | `libevl` git repo | `stdenv.mkDerivation` with meson |
| Rust API (`evl-sys` + `revl`) | `evl-sys` / `revl` git repos | `rustPlatform.buildRustPackage` |

Unlike Xenomai 3, the EVL kernel tree already contains Dovetail and the EVL core —
**no separate patch application needed**. This makes the NixOS packaging unusually clean.

**The Rust API is not part of `libevl`.** It ships as two separate crates, hosted only on
GitLab (not crates.io):

- [`evl-sys`](https://gitlab.com/Xenomai/xenomai4/evl-sys) — bindgen-generated FFI bindings to the `libevl` C interface.
- [`revl`](https://gitlab.com/Xenomai/xenomai4/revl) — the idiomatic Rust wrapper built on top of `evl-sys`.

If you only need the C API, skip Step 3 below.

---

## Suggested File Layout

```
.
├── flake.nix
├── linux-evl.nix          # custom kernel derivation
├── libevl.nix              # userspace library derivation
├── evl-rust-app.nix        # Rust application linked against evl-sys/revl (optional)
└── modules/
    └── xenomai4.nix       # NixOS module tying everything together
```

---

## Step 1 — Kernel (`linux-evl.nix`)

```nix
# linux-evl.nix
{ pkgs, lib }:

let
  # ── Shared kernel source ─────────────────────────────────────────────────
  # Both the kernel build AND libevl consume this tree (for UAPI headers).
  # Factor it out so Nix downloads it only once.
  #
  # Get the hash with:
  #   nix-prefetch-git --url https://gitlab.com/xenomai/xenomai4/linux-evl.git \
  #                    --rev FULL_COMMIT_HASH
  evlSrc = pkgs.fetchgit {
    url    = "https://gitlab.com/xenomai/xenomai4/linux-evl.git";
    rev    = "FULL_COMMIT_HASH";   # ← see "Tracking tip" below — do NOT use a branch name
    sha256 = lib.fakeSha256;       # ← replace after first build failure reveals the real hash
  };

  # ── Version strings ──────────────────────────────────────────────────────
  # modDirVersion MUST match `make kernelversion` output from the linux-evl source.
  # Check: head -6 Makefile  →  VERSION / PATCHLEVEL / SUBLEVEL / EXTRAVERSION
  # E.g.: EXTRAVERSION = -evl0  →  modDirVersion = "6.12.22-evl0"
  version       = "6.12.22";     # ← fill in from the Makefile at your pinned commit
  modDirVersion = version;       # ← adjust if EXTRAVERSION is non-empty

in
pkgs.buildLinux {
  inherit version modDirVersion;
  src = evlSrc;

  # EVL is already in the tree — zero external patches needed
  kernelPatches = [];

  structuredExtraConfig = with lib.kernel; {
    # ── EVL core ───────────────────────────────────────────────────────────
    EVL          = yes;   # Dovetail interrupt pipeline + EVL real-time core
    EVL_LATMUS   = yes;   # latency measurement driver  (required by `latmus`)
    EVL_HECTIC   = yes;   # context-switch tester       (required by `hectic`)
    EVL_RUNSTATS = yes;   # per-thread runtime statistics
    EVL_WATCHDOG = yes;   # detect runaway RT threads

    # ── Optional EVL schedulers ────────────────────────────────────────────
    # EVL_SCHED_QUOTA = yes;   # quota-based scheduling
    # EVL_SCHED_TP    = yes;   # time-partitioning scheduling

    # ── Optional out-of-band networking ────────────────────────────────────
    # EVL_NET = yes;

    # ── RT-friendly Linux-side settings ────────────────────────────────────
    HZ_1000      = yes;   # 1000 Hz timer tick (lower latency than default 250 Hz)
    NO_HZ_FULL   = yes;   # full dynticks — pair with nohz_full= boot param
    RCU_NOCB_CPU = yes;   # offload RCU callbacks — pair with rcu_nocbs= boot param
  };

  # nixpkgs' config validator doesn't know EVL symbols; suppress false errors.
  # Real build errors are still surfaced.
  ignoreConfigErrors = true;

  extraMeta = {
    description = "Linux kernel with Xenomai 4 EVL core (Dovetail interrupt pipeline)";
    branch      = "tip of linux-evl (rolling, rebased branch — see note below)";
  };

  # Expose the shared source so libevl.nix (and evl-rust-app.nix) can reference it
  # without a second download
  passthru = { inherit evlSrc; };
}
```

### Tracking the *tip* of `linux-evl` instead of a frozen stable branch

The `linux-evl` repository's branch layout has changed since this guide was first written,
and it's worth understanding because it affects how you pin `rev`:

- Branches named `vX.Y(.y)-evl-rebase` are the actively-developed track. As the name says,
  they're periodically **rebased** — restacked on top of newer upstream kernel tags — so the
  branch is force-pushed in place rather than fast-forwarded.
- Branches named `vX.Y.y-cip-evl-rebase` track the Civil Infrastructure Platform's long-term
  support kernels — more conservative, less churn.
- "Tip" means the most recent commit on one of the rolling `-evl-rebase` branches.

**Don't put a branch name directly in `fetchgit`'s `rev` field.** Because these branches get
rebased, a branch name you pin today may point at different (or unreachable) history next
month — which is exactly what happened to this guide's original `stable/v6.12.y-evl`
reference; that branch no longer exists under the current naming. Instead, resolve a concrete
commit hash before pinning:

```bash
# Resolves whatever the repo's current default/tip branch is, without hardcoding its name
git ls-remote https://gitlab.com/xenomai/xenomai4/linux-evl.git HEAD

# Or target a specific rolling branch explicitly once you know its current name:
git ls-remote https://gitlab.com/xenomai/xenomai4/linux-evl.git refs/heads/v6.18.y-evl-rebase
```

Take the resulting commit hash, put it in `rev`, then build once to get the real `sha256`
(replacing `lib.fakeSha256`).

**Practical consequences of tracking tip:**

- You'll need to re-pin `rev` / `sha256` far more often than with a stable/CIP branch — your
  pinned commit can eventually fall out of the branch's reachable history entirely after a
  rebase.
- Re-derive `version` / `modDirVersion` from the Makefile *every time* you re-pin. Tip already
  tracks kernel releases well past v6.12 (tags exist up to `v6.18.7-evl2-rebase` and beyond),
  so don't assume the values shown above still apply.

### Getting `modDirVersion` exactly right

This is the single most common source of boot failures with custom kernels in NixOS.
The string must match what `make kernelversion` produces from the linux-evl tree.
Check the first six lines of the Makefile in the repo:

```
VERSION = 6
PATCHLEVEL = 12
SUBLEVEL = 22
EXTRAVERSION = -evl0     ← non-empty! include it in modDirVersion
NAME = ...
```

→ `modDirVersion = "6.12.22-evl0"`

If you get this wrong, the kernel will either fail to build or modules will fail to load
(the `/lib/modules/` directory name won't match).

---

## Step 2 — Userspace library (`libevl.nix`)

```nix
# libevl.nix
{ pkgs, lib, linux-evl }:

pkgs.stdenv.mkDerivation {
  pname   = "libevl";
  version = "59";   # pinned to release r59, see note below

  src = pkgs.fetchgit {
    url    = "https://gitlab.com/xenomai/xenomai4/libevl.git";
    rev    = "r59";                # ← a tag works directly with fetchgit
    sha256 = lib.fakeSha256;       # ← fill in after first build
  };

  nativeBuildInputs = with pkgs; [ meson ninja pkg-config ];

  # -Duapi points at the FULL kernel source tree.
  # libevl's meson.build finds EVL UAPI headers at:
  #   <uapi>/include/uapi/evl/*.h
  # We reuse linux-evl.evlSrc (promoted from passthru) to avoid a second download.
  mesonFlags = [
    "-Duapi=${linux-evl.evlSrc}"
    "-Dbuildtype=release"
    "-Dinstall-uapi=false"   # kernel headers are installed separately
    # ↑ Reconsider this if you're also building evl-rust-app.nix — see Step 3.
  ];

  meta = with lib; {
    description = "Userspace library and tools for the Xenomai 4 EVL real-time core";
    homepage    = "https://v4.xenomai.org";
    license     = licenses.lgpl21Plus;
    platforms   = platforms.linux;
  };
}
```

### Why pin libevl to a release tag while the kernel tracks tip?

`r59` (like other `rN` tags) is a stable, immutable release of `libevl` — unlike the rolling
kernel branches, libevl's `master` branch only ever gains tagged releases and is never
rebased, so pinning to a tag here is safe and won't need re-pinning on a schedule.

This *does* introduce a new risk, though: pairing a fixed userspace release with a
rolling-tip kernel means the two are no longer guaranteed to agree on ABI. See
**Important Caveats** below — check `evl -V` after boot, every time you update either pin.

**Why `linux-evl.evlSrc`?**
The `passthru = { inherit evlSrc; }` in `linux-evl.nix` promotes `evlSrc` as a direct
attribute on the derivation. Because `fetchgit` is a fixed-output derivation, Nix stores
it once and both the kernel build and libevl share the same store path — no duplicate
download of the (large) kernel tree.

---

## Step 3 — Rust application (`evl-rust-app.nix`) — optional

Skip this step if you're only using the C API.

Since neither `evl-sys` nor `revl` is published to crates.io, your application's
`Cargo.toml` references them as git dependencies, e.g.:

```toml
# Cargo.toml (your application)
[dependencies]
revl = { git = "https://gitlab.com/Xenomai/xenomai4/revl.git", tag = "v0.6.0" }
```

`buildRustPackage`'s vendoring can't fetch non-registry crates automatically the way it
does for crates.io dependencies — you need to supply explicit output hashes for each git
dependency in `cargoLock.outputHashes`:

```nix
# evl-rust-app.nix
{ pkgs, lib, libevl }:

pkgs.rustPlatform.buildRustPackage {
  pname   = "my-evl-app";
  version = "0.1.0";
  src     = ./my-evl-app;   # your Rust project directory

  cargoLock = ./my-evl-app/Cargo.lock;
  cargoLock.outputHashes = {
    # Keys must match the exact "name-version" string Cargo.lock resolved to for each
    # git dependency — Nix will tell you the correct key on the first build failure.
    "evl-sys-0.32.1" = "sha256-FILL_IN_AFTER_FIRST_BUILD_FAILURE=";
    "revl-0.6.0"     = "sha256-FILL_IN_AFTER_FIRST_BUILD_FAILURE=";
  };

  # bindgenHook supplies libclang, which evl-sys's build.rs needs to generate
  # FFI bindings against libevl's headers.
  nativeBuildInputs = with pkgs; [ pkg-config rustPlatform.bindgenHook ];

  # Provides libevl.so, its headers, and its pkg-config (.pc) metadata.
  buildInputs = [ libevl ];
}
```

**Verify before relying on this:** `evl-sys`'s `build.rs` may expect the EVL UAPI headers
to come from `libevl`'s own install tree rather than being pointed at the kernel source
directly. If so, you'll need `-Dinstall-uapi=true` on the `libevl` derivation used here
(see the note in Step 2), or to pass `linux-evl.evlSrc` to the Rust build through whatever
environment variable `evl-sys` expects. Check `evl-sys`'s README / `build.rs` once you've
cloned it — this is the one part of this guide not yet confirmed against the actual build
script.

---

## Step 4 — NixOS module (`modules/xenomai4.nix`)

```nix
# modules/xenomai4.nix
{ config, pkgs, lib, ... }:

let
  cfg           = config.hardware.xenomai4;
  linux-evl     = pkgs.callPackage ../linux-evl.nix {};
  linuxPkgs-evl = pkgs.linuxPackagesFor linux-evl;
  libevl        = pkgs.callPackage ../libevl.nix { inherit linux-evl; };
  # my-evl-app  = pkgs.callPackage ../evl-rust-app.nix { inherit libevl; };  # optional
in {

  options.hardware.xenomai4 = {

    enable = lib.mkEnableOption "Xenomai 4 (EVL) real-time kernel and userspace";

    isolatedCpus = lib.mkOption {
      type        = with lib.types; listOf int;
      default     = [];
      example     = [ 2 3 ];
      description = ''
        CPU core indices to isolate for real-time tasks.
        These are handed off via isolcpus/nohz_full/rcu_nocbs boot parameters.
        Leave empty if you don't need CPU isolation (e.g. during initial bring-up).
      '';
    };

  };

  config = lib.mkIf cfg.enable {

    # ── Kernel ──────────────────────────────────────────────────────────────
    boot.kernelPackages = linuxPkgs-evl;

    boot.kernelParams =
      let
        cpuList = lib.concatStringsSep "," (map toString cfg.isolatedCpus);
      in
      lib.optionals (cfg.isolatedCpus != []) [
        # Pull isolated CPUs out of the Linux scheduler, IRQ balancer, and RCU
        "isolcpus=domain,managed_irq,${cpuList}"
        "nohz_full=${cpuList}"
        "rcu_nocbs=${cpuList}"
      ] ++ [
        "nosoftlockup"               # don't report EVL RT threads as hung
        "nowatchdog"                 # Linux watchdog; EVL has its own (EVL_WATCHDOG)
        "transparent_hugepage=never" # THP page faults cause latency spikes
        "processor.max_cstate=1"     # keep CPUs in shallow idle; deep sleep adds wake latency
      ];

    # ── Userspace ────────────────────────────────────────────────────────────
    environment.systemPackages = [ libevl ];   # installs latmus, hectic, evl, evl-ps …
    # environment.systemPackages = [ libevl my-evl-app ];   # if using Step 3

    # ── udev: give the realtime group access to /dev/evl/* ───────────────────
    services.udev.extraRules = ''
      SUBSYSTEM=="evl", GROUP="realtime", MODE="0660"
    '';

    # ── Realtime group + scheduling limits ───────────────────────────────────
    users.groups.realtime = {};

    security.pam.loginLimits = [
      { domain = "@realtime"; type = "-"; item = "rtprio";  value = "99";        }
      { domain = "@realtime"; type = "-"; item = "memlock"; value = "unlimited"; }
      { domain = "@realtime"; type = "-"; item = "nice";    value = "-20";       }
    ];

    # ── Prevent CPU frequency scaling jitter on RT cores ─────────────────────
    powerManagement.cpuFreqGovernor = lib.mkDefault "performance";

    # ── irqbalance spreads IRQs across cores including RT-isolated ones ───────
    services.irqbalance.enable = lib.mkDefault false;

  };
}
```

---

## Step 5 — Flake (`flake.nix`)

```nix
# flake.nix
{
  description = "NixOS system with Xenomai 4 (EVL) real-time core";

  inputs.nixpkgs.url = "github:NixOS/nixpkgs/nixos-unstable";

  outputs = { self, nixpkgs }:
  let
    system = "x86_64-linux";   # change to aarch64-linux for ARM targets
    pkgs   = nixpkgs.legacyPackages.${system};
  in {

    # ── Individual packages (useful for CI / testing) ──────────────────────
    packages.${system} = rec {
      linux-evl      = pkgs.callPackage ./linux-evl.nix {};
      linuxPkgs-evl  = pkgs.linuxPackagesFor linux-evl;
      libevl         = pkgs.callPackage ./libevl.nix { inherit linux-evl; };
      my-evl-app     = pkgs.callPackage ./evl-rust-app.nix { inherit libevl; };  # optional
    };

    # ── NixOS system configuration ──────────────────────────────────────────
    nixosConfigurations.my-rt-system = nixpkgs.lib.nixosSystem {
      inherit system;
      modules = [
        ./modules/xenomai4.nix

        ({ ... }: {
          hardware.xenomai4 = {
            enable       = true;
            isolatedCpus = [ 2 3 ];   # ← adjust to your CPU topology
          };

          # Add users that run RT tasks to the realtime group
          users.users.youruser.extraGroups = [ "realtime" ];
        })

        # Your hardware-configuration.nix and other modules go here
        # ./hardware-configuration.nix
      ];
    };

  };
}
```

---

## First-Run Workflow

```bash
# 1. Resolve the exact commit hash for the kernel tree (tip — see Step 1's note on why
#    a branch name alone isn't safe to pin)
git ls-remote https://gitlab.com/xenomai/xenomai4/linux-evl.git HEAD

nix-prefetch-git \
  --url https://gitlab.com/xenomai/xenomai4/linux-evl.git \
  --rev <commit-hash-from-above>
# → outputs: rev, sha256

# 2. Get the hash for the libevl r59 release tag
nix-prefetch-git \
  --url https://gitlab.com/xenomai/xenomai4/libevl.git \
  --rev r59
# → outputs: rev, sha256

# 3. Fill rev + sha256 into linux-evl.nix and libevl.nix.
#    Also check linux-evl's Makefile (at your pinned commit) for the correct modDirVersion.

# 4. Build the kernel first to catch version/config issues early
nix build .#packages.x86_64-linux.linux-evl

# 5. Build libevl
nix build .#packages.x86_64-linux.libevl

# 6. (Optional) Build the Rust application — expect to iterate on cargoLock.outputHashes
nix build .#packages.x86_64-linux.my-evl-app

# 7. Switch the system
sudo nixos-rebuild switch --flake .#my-rt-system

# 8. Reboot into the EVL kernel, then verify
dmesg | grep -i evl
#   [EVL] core I-pipe v6 enabled
#   [EVL] enabling real-time services
```

---

## Testing After Boot

```bash
# Confirm libevl and the running kernel agree on ABI — critical when pinning
# a fixed libevl release against a rolling-tip kernel (see Important Caveats)
evl -V
dmesg | grep -i abi

# Latency measurement — run for ~60s under load
latmus -r              # timer-based latency (should be <10 µs on bare metal)
latmus -Z -r           # same, with synthetic load

# Context-switch sanity check
hectic -Z

# List EVL threads
evl ps
```

---

## Important Caveats

**`modDirVersion` must be exact.**
It has to match `make kernelversion` verbatim. If the EVL branch appends `-evl0` as
EXTRAVERSION, you must include that. Wrong value → kernel won't boot or modules won't load.

**ABI matching between kernel and libevl — especially with mixed pins.**
The EVL project maintains ABI stability within a stable branch, but always pin both
`linux-evl` and `libevl` to commits from the same era. The ABI revision is visible in
`dmesg` and in the libevl source as `EVL_ABI_LEVEL`. **This matters more than usual if
you're tracking tip of `linux-evl` while pinning `libevl` to a fixed release like r59** —
tip can move past the ABI range a given libevl release supports. Run `evl -V` after every
boot following a re-pin of either component; a mismatch fails at runtime with `-ENOEXEC`
from `evl_init()` even though both pieces built successfully in isolation, since the build
process has no way to cross-check this for you.

**Rolling `-evl-rebase` branches get force-pushed, not just appended to.**
If you're pinning `linux-evl` to tip rather than a CIP/stable branch, expect to re-resolve
and re-pin `rev` on a regular cadence — a commit you pinned today can fall out of the
branch's reachable history after the next rebase. Use `git ls-remote ... HEAD` rather than
hardcoding a branch name, since the branch-naming scheme itself has already changed once.

**`ignoreConfigErrors = true` is safe here.**
It only suppresses the nixpkgs-side config validator's complaints about symbols it doesn't
know (EVL, Dovetail). Real kernel build errors are still surfaced normally.

**`evl-sys` / `revl` are git dependencies, not crates.io packages.**
`buildRustPackage`'s automatic vendoring only works for registry (crates.io) dependencies.
For git dependencies you must supply `cargoLock.outputHashes` keyed by the exact
`name-version` string Cargo resolved — get the correct key from the first build's error
output rather than guessing it.

**Nix store paths and RT threads.**
Your RT application must not access the Nix store at runtime from a real-time EVL thread.
Store paths live on a normal filesystem subject to lock contention. Pre-load all data
before entering RT context and call `mlockall(MCL_CURRENT | MCL_FUTURE)` to prevent
page faults. This applies equally whether your application is written in C against
`libevl` or in Rust against `revl`.

**`irqbalance` and isolated CPUs.**
The module disables irqbalance by default (`mkDefault false`). If you need it for
non-RT cores, configure it with `--isolcpus` to keep it away from your RT cores.

**Cross-compilation (ARM targets — i.MX, RPi, etc.).**
Point the flake at `system = "aarch64-linux"` and add
`crossSystem = lib.systems.examples.aarch64-multiplatform` to `nixosSystem`.
For libevl, pass the appropriate meson cross-file via `mesonFlags`:
```
  "-Dcross_file=${linux-evl.evlSrc}/meson/aarch64-linux-gnu"
```
The libevl source ships `meson/aarch64-linux-gnu` and `meson/arm-linux-gnueabihf`
out of the box. Cross-compiling the Rust layer adds another moving part — bindgen
needs a target-appropriate libclang/sysroot, which `rustPlatform.bindgenHook` does not
configure for you automatically when cross-compiling; expect to set `BINDGEN_EXTRA_CLANG_ARGS`
or an equivalent cross sysroot flag.

**For production, consider `linuxManualConfig` instead of `buildLinux`.**
`buildLinux` starts from the nixpkgs base config and adds your extras on top.
For a tightly tuned RT system you may want full control of every `CONFIG_*`
symbol — in that case, use `pkgs.linuxManualConfig` with a hand-crafted `.config`
file as `configfile`. You lose the automatic NixOS-base-config inheritance but
gain exact control over latency-affecting options (e.g. `TRANSPARENT_HUGEPAGE=n`,
`DEBUG_*=n`, `PREEMPT=y`).
