# Xenomai 4 (EVL) on NixOS — Declarative Setup Guide

## Overview

Xenomai 4 requires exactly two deliverables:

| Piece | Source | NixOS tool |
|---|---|---|
| EVL kernel (Dovetail + EVL core) | `linux-evl` git repo | `buildLinux` + `linuxPackagesFor` |
| `libevl` (userspace lib + utilities) | `libevl` git repo | `stdenv.mkDerivation` with meson |

Unlike Xenomai 3, the EVL kernel tree already contains Dovetail and the EVL core —
**no separate patch application needed**. This makes the NixOS packaging unusually clean.

---

## Suggested File Layout

```
.
├── flake.nix
├── linux-evl.nix          # custom kernel derivation
├── libevl.nix             # userspace library derivation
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
  # Get hashes with:
  #   nix-prefetch-git --url https://gitlab.com/xenomai/xenomai4/linux-evl.git \
  #                    --rev stable/v6.12.y-evl
  evlSrc = pkgs.fetchgit {
    url    = "https://gitlab.com/xenomai/xenomai4/linux-evl.git";
    rev    = "FULL_COMMIT_HASH";   # ← replace with actual commit hash
    sha256 = lib.fakeSha256;       # ← replace after first build failure reveals the real hash
  };

  # ── Version strings ──────────────────────────────────────────────────────
  # modDirVersion MUST match `make kernelversion` output from the linux-evl source.
  # Check: head -6 Makefile  →  VERSION / PATCHLEVEL / SUBLEVEL / EXTRAVERSION
  # E.g.: EXTRAVERSION = -evl0  →  modDirVersion = "6.12.22-evl0"
  version       = "6.12.22";     # ← fill in from the Makefile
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
    branch      = "stable/v6.12.y-evl";
  };

  # Expose the shared source so libevl.nix can reference it without a second download
  passthru = { inherit evlSrc; };
}
```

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
  version = "unstable-2025-06-01";   # update alongside your kernel revision

  src = pkgs.fetchgit {
    url    = "https://gitlab.com/xenomai/xenomai4/libevl.git";
    rev    = "FULL_COMMIT_HASH";   # ← pin to a commit whose ABI matches your kernel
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
  ];

  meta = with lib; {
    description = "Userspace library and tools for the Xenomai 4 EVL real-time core";
    homepage    = "https://v4.xenomai.org";
    license     = licenses.lgpl21Plus;
    platforms   = platforms.linux;
  };
}
```

**Why `linux-evl.evlSrc`?**
The `passthru = { inherit evlSrc; }` in `linux-evl.nix` promotes `evlSrc` as a direct
attribute on the derivation. Because `fetchgit` is a fixed-output derivation, Nix stores
it once and both the kernel build and libevl share the same store path — no duplicate
download of the (large) kernel tree.

---

## Step 3 — NixOS module (`modules/xenomai4.nix`)

```nix
# modules/xenomai4.nix
{ config, pkgs, lib, ... }:

let
  cfg           = config.hardware.xenomai4;
  linux-evl     = pkgs.callPackage ../linux-evl.nix {};
  linuxPkgs-evl = pkgs.linuxPackagesFor linux-evl;
  libevl        = pkgs.callPackage ../libevl.nix { inherit linux-evl; };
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

## Step 4 — Flake (`flake.nix`)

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
# 1. Discover the exact commit hashes for both repos
nix-prefetch-git \
  --url https://gitlab.com/xenomai/xenomai4/linux-evl.git \
  --rev stable/v6.12.y-evl
# → outputs: rev, sha256

nix-prefetch-git \
  --url https://gitlab.com/xenomai/xenomai4/libevl.git \
  --rev master
# → outputs: rev, sha256

# 2. Fill rev + sha256 into linux-evl.nix and libevl.nix.
#    Also check linux-evl's Makefile for the correct modDirVersion.

# 3. Build the kernel first to catch version/config issues early
nix build .#packages.x86_64-linux.linux-evl

# 4. Build libevl
nix build .#packages.x86_64-linux.libevl

# 5. Switch the system
sudo nixos-rebuild switch --flake .#my-rt-system

# 6. Reboot into the EVL kernel, then verify
dmesg | grep -i evl
#   [EVL] core I-pipe v6 enabled
#   [EVL] enabling real-time services
```

---

## Testing After Boot

```bash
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

**ABI matching between kernel and libevl.**
The EVL project maintains ABI stability within a stable branch, but always pin both
`linux-evl` and `libevl` to commits from the same era. The ABI revision is visible in
`dmesg` and in the libevl source as `EVL_ABI_LEVEL`.

**`ignoreConfigErrors = true` is safe here.**
It only suppresses the nixpkgs-side config validator's complaints about symbols it doesn't
know (EVL, Dovetail). Real kernel build errors are still surfaced normally.

**Nix store paths and RT threads.**
Your RT application must not access the Nix store at runtime from a real-time EVL thread.
Store paths live on a normal filesystem subject to lock contention. Pre-load all data
before entering RT context and call `mlockall(MCL_CURRENT | MCL_FUTURE)` to prevent
page faults.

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
out of the box.

**For production, consider `linuxManualConfig` instead of `buildLinux`.**
`buildLinux` starts from the nixpkgs base config and adds your extras on top.
For a tightly tuned RT system you may want full control of every `CONFIG_*`
symbol — in that case, use `pkgs.linuxManualConfig` with a hand-crafted `.config`
file as `configfile`. You lose the automatic NixOS-base-config inheritance but
gain exact control over latency-affecting options (e.g. `TRANSPARENT_HUGEPAGE=n`,
`DEBUG_*=n`, `PREEMPT=y`).
