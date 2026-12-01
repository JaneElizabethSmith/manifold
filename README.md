<p align="center">
  <img src="assets/manifold-mark.png" alt="Manifold" width="120" />
</p>

<h1 align="center">Manifold</h1>

<p align="center">
  <b>An open-source toolkit for programming and running industrial machines: draw your control logic in the browser, run it on a real-time controller, and manage a whole fleet of them from the cloud.</b>
</p>

<p align="center">
  <img alt="status" src="https://img.shields.io/badge/status-early%20development-orange" />
  <img alt="editor" src="https://img.shields.io/badge/editor-MVP%20in%20progress-blue" />
  <img alt="runtime" src="https://img.shields.io/badge/runtime-design%20phase-lightgrey" />
  <img alt="build" src="https://img.shields.io/badge/editor%20build%20step-none-brightgreen" />
</p>

---

## The short version

Factories, packaging lines, pumps and robots are run by small industrial computers called **PLCs** (programmable logic controllers). Someone has to program them, and today that usually means a closed, vendor-specific toolchain: a proprietary editor, a proprietary runtime and a proprietary cloud.

**Manifold is an attempt to build that whole chain in the open, from modern parts:**

| Part | In plain words | Status |
|---|---|---|
| **Editor** | A web app where you draw control programs (ladder diagrams, flowcharts, function blocks) and the text version updates automatically | **Works today** |
| **Runtime** | The software on the industrial computer that actually runs your program, many times per second, and talks to motors and sensors | Designed, not built yet |
| **Server ("cloud")** | A backend that collects data from every controller and lets you update and monitor hundreds or thousands of them at once | Designed, not built yet |
| **Simulators** | Fake machines, either as math equations or as a 3D scene, so you can test a program without risking real hardware | Designed, not built yet |

> **Honest status:** only the editor exists and is being polished. Everything else is architecture, written specifications and reference tests. See the [roadmap](#roadmap).

### A few terms, in case they're new

- **PLC**: a rugged computer that runs a control program in a fixed loop ("read inputs → decide → set outputs"), typically every few milliseconds.
- **IEC 61131-3**: the international standard that defines the five classic PLC programming languages. Manifold supports four of them:
  **LD** (ladder diagram, looks like an electrical circuit), **FBD** (function block diagram, boxes connected by wires), **SFC** (sequential function chart, a flowchart of steps) and **ST** (structured text, looks like Pascal).
- **IEC 61499**: a newer standard that structures a control system as event-driven blocks. Manifold calls these "holon" blocks.
- **Real-time**: the computer must react within a guaranteed time limit, every time. A late answer counts as a wrong answer.
- **Fieldbus**: the wiring and protocols (EtherCAT, Modbus) used to talk to drives, sensors and operator panels.

---

## The big picture

<p align="center">
  <img src="assets/manifold_ecosystem.png" alt="Manifold ecosystem" />
</p>

The project has three tracks that all meet at one runtime:

| Track | What it does |
|---|---|
| **IEC toolchain** (red) | You draw a program in the editor → a *transpiler* translates it into a simple, strict internal form → the runtime executes it. A small `project` config file (in **TOML**) describes the machine setup. |
| **Co-simulation** (blue) | You describe your machine or process as math in **Math-lang** (a language that looks like a maths textbook) and run it *together with* the real controller program, so the controller "sees" a virtual machine. |
| **Scene simulation** (green) | A 3D scene built in the **Godot** game engine (scripted in **GDScript**) is connected to the runtime, so you can literally watch the virtual machine move. |

The idea: test your control program against a simulated machine, with numbers *and* visuals, before it ever touches real equipment.

---

## What the editor can do today

- **Draw and edit four PLC languages**
  - **Ladder (LD)**: contacts, coils, branches, function blocks; drag elements to reorder
  - **Function blocks (FBD)**: automatic layout, optional free placement, wires with line-jump markers
  - **Flowcharts (SFC)**: steps, alternative and parallel paths, action types
  - **Structured text (ST)**: text editing with previews
- **Event-driven blocks (IEC 61499)**: basic, composite and service blocks, a state-chart editor, and the standard library of event blocks (timers, splitters, counters, flip-flops and so on)
- **Project files**: describe which programs run on which device and how often (`project.iec`), editable graphically
- **Shared definitions**: custom data types, global variables and block interfaces (`.decl` files)
- **Text and diagram always agree**: edit either one and the other follows
- **Safe while typing**: if your text is temporarily invalid, nothing is lost and the status bar explains the problem
- **Everyday comforts**: undo/redo, right-click menus, floating toolbars, drag and drop, light and dark mode
- **Built-in checks**: catches things like undeclared variables, type mismatches, two places writing to the same output, and malformed flowcharts
- **No build step**: plain browser code, no framework, no bundler. Open the page and it works.

### Screenshots

<table>
  <tr>
    <td align="center"><b>Ladder Diagram (LD)</b><br/><img src="assets/ladder_diagram.png" width="420" /></td>
    <td align="center"><b>Function Block Diagram (FBD)</b><br/><img src="assets/function_block_diagram.png" width="420" /></td>
  </tr>
  <tr>
    <td align="center"><b>Sequential Function Chart (SFC)</b><br/><img src="assets/sequential_function_chart.png" width="420" /></td>
    <td align="center"><b>Structured Text (ST)</b><br/><img src="assets/structured_text.png" width="420" /></td>
  </tr>
  <tr>
    <td align="center"><b>Holon: basic</b><br/><img src="assets/holon_basic.png" width="420" /></td>
    <td align="center"><b>Holon: composite</b><br/><img src="assets/holon_composite.png" width="420" /></td>
  </tr>
  <tr>
    <td align="center"><b>Project (IEC 61131)</b><br/><img src="assets/project_61131.png" width="420" /></td>
    <td align="center"><b>Project (IEC 61499)</b><br/><img src="assets/project_61499.png" width="420" /></td>
  </tr>
</table>

---

## Try it

No installation needed.

```bash
git clone https://github.com/<you>/manifold.git
cd manifold

# Option 1: just open index.html in your browser
# Option 2: serve it locally
python3 -m http.server 8000
# then visit http://localhost:8000
```

Drag any file from [`examples/`](examples/) onto the editor to see it drawn (`.ld`, `.fbd`, `.sfc`, `.st`, `.hd`, `.decl`, `.iec`).

To run the automated tests (needs Node.js):

```bash
npm install
npm test
```

### What a program looks like

Behind every diagram is a small, readable text format. This is a ladder rung that turns on `motor_ok` whenever `motor` is on:

```il
VAR
    motor    : bool;
    motor_ok : bool;
END_VAR;

RUNG motor_indication
    XIC motor;      // "examine if closed": is the input on?
    OTE motor_ok;   // "output energize": turn the output on
END_RUNG;
```

The editor draws this as a ladder rung. If you drag things around in the drawing, the editor rewrites the text for you. Because it's plain text, your programs work well with Git (diffs, reviews, history).

A flowchart (SFC) with two alternative paths:

```il
CHART alternative_branch
    INITIAL STEP S1
        TRANSITION TO S2 WHEN t1;   // go to S2 if t1 becomes true
        TRANSITION TO S3 WHEN t2;   // or to S3 if t2 does
    END_STEP;
    STEP S2 TRANSITION TO S4 WHEN t3; END_STEP;
    STEP S3 TRANSITION TO S4 WHEN t4; END_STEP;
    STEP S4 END_STEP;
END_CHART;
```

Formal grammar: [`specification/`](specification/). Keyword reference: [`specification/REFERENCE.md`](specification/REFERENCE.md).

---

## How it works

### The editor

```mermaid
flowchart LR
    T[Program text<br/>the source of truth] -->|parse| A[Structured tree]
    A -->|draw| G[Diagram]
    G -. you edit the diagram .-> C[Change the tree]
    C -->|write text back| T
```

The text is always the "real" program. The diagram is just a picture drawn from it. When you edit the picture, the editor changes the program and writes the text back. This keeps the two from drifting apart. More detail in [`specification/ARCHITECTURE.md`](specification/ARCHITECTURE.md).

### The runtime (planned)

The controller software is split in two so that the time-critical work is never disturbed by everything else:

```mermaid
flowchart LR
    IDE <-->|gRPC| Linux[Linux Runtime]
    Linux <-->|MQTT / Sparkplug B| Cloud
    Linux <-->|xbuf| Xeno[Xenomai Runtime]
    Linux <-->|SQL| Turso[(Turso)]
    Linux <-->|Modbus RTU| System[Sensors / actuators]
    Linux <-->|Modbus TCP Secure| Visu[Visualization Runtime]
    Xeno <-->|oob-igb| Driver
    Driver <-->|EtherCAT| System
```

- The **Linux runtime** handles the "office work": talking to the editor, sending data to the cloud, storing variables, and speaking to simpler devices.
- The **Xenomai runtime** handles the "stopwatch work": it runs the control loop with strict timing and drives the motors over EtherCAT.

| What it's for | Technology | In plain words |
|---|---|---|
| Language and compiler | **Rust**, built with **Ferrocene** | Rust is a memory-safe systems language; Ferrocene is a safety-certified version of its compiler |
| Operating system | **NixOS** | The whole system is described in config files, so setups are reproducible |
| Real-time behavior | **Xenomai 4** | Adds guaranteed timing on top of Linux ("firm real-time") |
| Motor drives | **ethercrab** | Speaks **EtherCAT**, a fast industrial network for drives |
| Sensors and actuators | **tokio-modbus** | Speaks **Modbus RTU**, a simple serial protocol |
| Operator panels | **oxirs-modbus** | Speaks **Modbus TCP Secure**, the encrypted network version |
| Sending data to the cloud | **rumqtt** with **Sparkplug B** | **MQTT** is a lightweight messaging protocol; Sparkplug B is the industrial convention on top of it |
| Storing variables and program code | **Turso** | A small embedded SQL database |
| Setting up communication channels | **TOML** | Simple, human-readable config files |

### The fleet and the cloud (planned)

The goal: manage **a thousand industrial PCs as easily as one**. Each controller ("client") and the central backend ("server") run NixOS.

| What it's for | Technology | In plain words |
|---|---|---|
| **Fleet management** | | |
| Configure many machines at once | **colmena** | Write one config file; it is applied to every industrial PC |
| Update safely over the air | **mender** | Send a new program or fix to all devices; if an update fails, the device rolls back automatically |
| **Data and monitoring** (server) | | |
| Collect machine data | **rumqttd** with **Sparkplug B** | The server-side MQTT broker that receives everything the controllers publish |
| Store it all | **Yugabyte** | A scalable distributed database that serves as the "data lake" and unified namespace (one organized place where all machine data lives) |
| Logs, metrics and traces | **OTEL-LGTM** | A ready-made stack for dashboards and monitoring |
| Gather device logs (client) | **OpenTelemetry collector** | A "log courier" that picks up messy logs from different sources, cleans them up and forwards them |
| **Security** | | |
| Who may log in | **Keycloak** | Only people with company accounts and two-factor authentication get in |
| Secure remote access | **Octelium** | A zero-trust VPN: access to each device is granted individually, not by being "on the network" |
| One rulebook for permissions | **Open Policy Agent** | A central decision-maker so every system applies the same access rules |
| Device identity | **step-ca** | Automatically issues and renews certificates so each device can prove who it is |
| Intrusion detection | **Wazuh** | A security camera and alarm for your systems: it flags break-in attempts and changes to system files |
| Network firewall (client) | **nftables** | Linux's built-in firewall, which also logs what happens |
| Activity recording (client) | **auditd** | Linux's built-in "record everything that happens" tool |
| Secrets in Git | **sops-nix** | Passwords and keys are stored encrypted in Git and decrypted only on authorized devices |
| **Reliability** | | |
| Accurate clocks | **chrony** | Keeps device clocks correct on unreliable networks, which matters for logs, certificates, alarms and troubleshooting |

---

## Math-lang (for the simulator)

Math-lang is a small language whose syntax **is** mathematical notation. It's meant for describing the machine or process being simulated: differential equations, transfer functions, matrices, vectors and more.
```
a := ℝ¹ [Volt]   := 1     ∎     # a voltage of 1 V
b := ℝ¹ [Ampere] := 1     ∎     # a current of 1 A
c := ℝ¹ [Watt]   := a ⋅ b ∎     # the power: volts times amps

x := 𝓛(                         # a Laplace transfer function
    (s + 1) /
    (s² + s¹ + 1)
) ∎
```

Highlights: variables with physical units, step-by-step pipelines (`↦`), exposing values for logging (`@`), piecewise functions, derivatives and integrals, and control-engineering operators (Laplace `𝓛`, discrete `𝓩`, trajectory `𝓣`).

---

## Roadmap

Legend: ✅ done · 🚧 in progress · 🧭 designed on paper · ⬜ not started

### 1. Graphical editor MVP 🚧 *(current focus)*

The first milestone is a dependable editor you can use on its own.

- ✅ Edit ladder, function block and flowchart programs graphically, with text and diagram in sync
- ✅ Event-driven (IEC 61499) blocks with state-chart editing
- ✅ Project files and shared declaration files
- ✅ Comments, undo/redo, menus, toolbars, light and dark mode
- ✅ Extensive automated tests for reading and writing the program format
- 🚧 Polish the day-to-day editing experience
- 🚧 Good text editing for Structured Text (a full graphical ST editor is *not* planned for this milestone)

### 2. Firm up the language and checks 🚧

- ✅ Formal grammars for the program format, the internal form, and the project file
- ✅ Check for "two writers on one output" (with a deliberate exception for set/reset pairs)
- 🚧 A full project-wide checker (types, names, references, task relationships)
- ⬜ Understand expressions properly (today, many expressions are stored as plain text)
- ⬜ Remember exactly where in the source each piece came from, for better error messages

### 3. The transpiler 🧭

Translates your drawn program into a simple internal form that the runtime executes. It must preserve the program's meaning exactly, so it comes before the runtime.

- 🧭 The internal form is specified; no working translator yet
- ⬜ Deterministic, independently tested translation
- ⬜ Function block execution order decided by data flow, never by where blocks sit on screen
- ⬜ Flowchart rules: simultaneous steps, action types, "last scan" cleanup, reset priority
- ⬜ Timers, counters, edge detection, arrays, strings, time values, I/O addresses

### 4. The runtime ⬜

- 🧭 Execution model: higher-priority tasks interrupt lower ones, a missed cycle is recoverable, a watchdog timeout is fatal
- ⬜ Linux side: editor connection, cloud messaging, variable storage
- ⬜ Real-time side: Xenomai 4 plus EtherCAT drive control
- ⬜ Modbus for sensors (serial) and panels (secure network)
- ⬜ Remembering values across power loss (retentive variables), plus start-up and restart behavior
- ⬜ How event-driven blocks start up and connect to the project file

### 5. Simulation ⬜

- ⬜ Math-lang editor and simulator
- ⬜ Co-simulation: virtual machine in Math-lang ⇄ real controller program
- ⬜ 3D scene in Godot connected to the runtime

### 6. Fleet and cloud ⬜

- ⬜ NixOS images and fleet-wide configuration (colmena)
- ⬜ Over-the-air updates with automatic rollback (mender)
- ⬜ Server stack: rumqttd, Yugabyte, OTEL-LGTM, Keycloak, Wazuh, Octelium, Open Policy Agent, step-ca

### Known rough edges in the editor

- A state chart with many states becomes very wide (no wrapping yet)
- Wires don't route around blocks
- Connections are made by clicking two pins; dragging from pin to pin isn't supported yet
- New event-driven blocks are placed automatically instead of where you click
- Some block types aren't fully cross-checked yet

### Open design questions

Tracked in detail in [`ROADMAP.md`](ROADMAP.md) and [`TODO.md`](TODO.md). Examples:

- What should happen when a watchdog (a "dead man's switch" timer) trips, and how is it acknowledged?
- If a short pulse is missed because the program was busy, is that acceptable or should it be queued?
- When two tasks share a variable, should each get a copy or should access be locked?
- What exactly is saved across power loss, when, and how does the machine restart afterwards?

---

## What's in this repository

```text
index.html                  the editor (open it in a browser)
js/                         the editor's code: reader, writer, checks, drawing, UI
specification/              formal definitions, AST/architecture docs and keyword reference
examples/                   sample programs you can drag into the editor
tests/                      automated tests
assets/                     the Manifold mark and the ecosystem diagram
misc/                       runtime and infrastructure notes
ROADMAP.md                  recommended development order and design notes
TODO.md                     detailed checklist and open questions
```

---

## Why build this?

- **Open and inspectable**: every layer can be read, reproduced (thanks to Nix) and reviewed in Git
- **Safer by design**: Rust on a safety-certified compiler instead of C on a closed runtime
- **Built for fleets**: a thousand controllers should be as easy to manage as one
- **Test before you touch hardware**: simulate the machine, in numbers and in 3D, against the real runtime

## Contributing

Ideas, issues and discussion are welcome, especially on how the translation to the internal form should behave and on the runtime's timing model. Please skim [`ROADMAP.md`](ROADMAP.md) first so we're aligned on priorities (editor first).

## License

Manifold is free software, released under the **GNU Affero General Public License, version 3 only** (`AGPL-3.0-only`). The full text is in [`LICENSE`](LICENSE).

Copyright (C) 2026 the Manifold authors.

In plain words: you may use, study, share and modify Manifold. If you run a modified version as a network service — for example a hosted editor or a fleet-management backend — the AGPL requires you to offer the corresponding source to the people who use it.
