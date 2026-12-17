<p align="center">
  <img src="assets/manifold-mark.png" alt="Manifold" width="120" />
</p>

<h1 align="center">Manifold</h1>

<p align="center">
  <b>Open-source software for programming and running industrial machines — draw your control logic in the browser, run it on the machine, and manage a whole fleet from the cloud.</b>
</p>

<p align="center">
  <img alt="status" src="https://img.shields.io/badge/status-early%20development-orange" />
  <img alt="editor" src="https://img.shields.io/badge/editor-works%20today-brightgreen" />
  <img alt="license" src="https://img.shields.io/badge/license-AGPL--3.0--only-blue" />
</p>

---

## The short version

Factories, packaging lines, pumps and robots are run by small industrial computers called **PLCs**. Someone has to tell those computers what to do, and today that usually means a closed, vendor-specific toolchain: one company's editor, one company's runtime and one company's cloud. If you ever want to leave, your programs and your know-how come with strings attached.

**Manifold is an attempt to build that whole chain in the open**, so that anyone can read it, improve it and run it.

| Part | In plain words | Status |
|---|---|---|
| **Editor** | A web app where you draw your control logic (ladder diagrams, flowcharts, function blocks) and the text version updates itself | **Works today** |
| **Runtime** | The software on the machine that actually runs your program, many times per second, and talks to motors and sensors | Planned |
| **Cloud** | A backend that gathers data from many machines and lets you update and watch them all at once | Planned |
| **Simulator** | A pretend machine — as maths equations or a 3D scene — so you can test a program without risking real hardware | Planned |

> **Honest status:** only the editor exists so far. Everything else is designed on paper. See the [roadmap](ROADMAP.md) for the plan.

### A few terms, in case they're new

- **PLC** — a rugged computer that runs a control program on repeat: read the inputs, decide, set the outputs, typically many times a second.
- **IEC 61131-3** — the international standard that defines the classic ways to write PLC programs. Manifold speaks four of them: **ladder** (looks like an electrical circuit), **function blocks** (boxes wired together), **flowcharts** (steps and transitions) and **structured text** (code that reads a little like Pascal).
- **IEC 61499** — a newer standard that builds control systems out of event-driven blocks. Manifold calls these "holon" blocks.
- **Real-time** — the machine has to react within a guaranteed time, every time. A late answer counts as a wrong answer.

---

## The big picture

<p align="center">
  <img src="assets/screenshots/manifold_ecosystem.png" alt="Manifold ecosystem" />
</p>

Manifold is meant to be one connected toolchain:

- **Draw** your control program in the editor.
- **Run** it on the machine.
- **Test** it against a simulated machine first — in numbers or in 3D — before it ever touches real equipment.
- **Manage** a whole fleet of machines from one place.

---

## What the editor can do today

- **Draw four kinds of PLC program** — ladder diagrams, function block diagrams, flowcharts and structured text — and watch the text and the picture stay in step.
- **Event-driven blocks** — build IEC 61499 "holon" blocks, with a state-chart editor and a palette of ready-made blocks such as timers, counters and flip-flops.
- **Project files** — say which program runs on which device, and how often, by drawing it.
- **Shared definitions** — reusable data types, global variables and block interfaces.
- **Edit either side** — change the text or the picture; whichever you touch, the other follows.
- **Safe while you type** — if your code is briefly incomplete, nothing is lost, and the status bar explains what is wrong.
- **Everyday conveniences** — undo and redo, right-click menus, toolbars, drag and drop, and a light or dark theme.
- **Built-in checks** — it warns about things like undeclared names, type mix-ups, and two places driving the same output at once.

### A look at the editor

<table>
  <tr>
    <td align="center"><b>Ladder Diagram (LD)</b><br/><img src="assets/screenshots/ladder_diagram.png" width="420" /></td>
    <td align="center"><b>Function Block Diagram (FBD)</b><br/><img src="assets/screenshots/function_block_diagram.png" width="420" /></td>
  </tr>
  <tr>
    <td align="center"><b>Sequential Function Chart (SFC)</b><br/><img src="assets/screenshots/sequential_function_chart.png" width="420" /></td>
    <td align="center"><b>Structured Text (ST)</b><br/><img src="assets/screenshots/structured_text.png" width="420" /></td>
  </tr>
  <tr>
    <td align="center"><b>Holon: basic</b><br/><img src="assets/screenshots/holon_basic.png" width="420" /></td>
    <td align="center"><b>Holon: composite</b><br/><img src="assets/screenshots/holon_composite.png" width="420" /></td>
  </tr>
  <tr>
    <td align="center"><b>Project (IEC 61131)</b><br/><img src="assets/screenshots/project_61131.png" width="420" /></td>
    <td align="center"><b>Project (IEC 61499)</b><br/><img src="assets/screenshots/project_61499.png" width="420" /></td>
  </tr>
</table>

---

## Try it

No installation and no build step — it is just a web page.

```bash
git clone https://github.com/JaneElizabethSmith/manifold.git
cd manifold

# Option 1: open index.html in your browser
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

Behind every picture is a small, readable text file. Here is a ladder rung that switches a motor on whenever its input is on:

```il
VAR
    motor    : bool;
    motor_ok : bool;
END_VAR;

RUNG motor_indication
    XIC motor;      // is the input on?
    OTE motor_ok;   // then turn the output on
END_RUNG;
```

The editor draws this as a rung. Move things around in the drawing, and the editor rewrites the text for you. Because it is plain text, your programs also work well with Git — easy to review, compare and keep a history of.

The formal language definition and keyword reference live in [`specification/`](specification/).

---

## How it works

Behind the scenes, the text is the "real" program and the diagram is just a picture drawn from it. When you edit the picture, the editor changes the program and writes the text back, so the two can never drift apart. More detail in [`specification/ARCHITECTURE.md`](specification/ARCHITECTURE.md).

The runtime, the cloud and the simulator are still on the drawing board. Their design is written down in [`ROADMAP.md`](ROADMAP.md).

---

## Math-lang (for the simulator)

To test a program, you need a machine to run it against. **Math-lang** is a small language whose syntax **is** mathematical notation, made for describing a machine or process: differential equations, transfer functions, matrices, vectors and more.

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

1. **A dependable editor** 🚧 *(current focus)* — draw and edit ladder, function block, flowchart and structured text programs, with the text and the diagram always in step.
2. **A firm language and good checks** 🚧 — the grammar is written down; a project-wide checker and clearer error messages are still to come.
3. **Turn drawings into something runnable** 🧭 — translate what you draw into instructions the runtime can execute.
4. **The runtime** ⬜ — run the program on the machine with guaranteed timing, and talk to motors, sensors and operator panels.
5. **Simulation** ⬜ — test a program against a simulated machine, in numbers and in 3D, before it ever touches real equipment.
6. **Fleet and cloud** ⬜ — update, monitor and manage a whole fleet of machines from one place.

The detailed notes live in [`ROADMAP.md`](ROADMAP.md) and [`TODO.md`](TODO.md).

---

## What's in this repository

```text
index.html                  the editor (open it in a browser)
js/                         the editor's code
styles/                     the style sheets
specification/              the language definition and design documents
examples/                   sample programs you can drag into the editor
examples/helpers/           supporting POU/type declarations used by the examples
tests/                      automated tests
assets/                     the images used in this README
ROADMAP.md                  where the project is going
TODO.md                     the detailed to-do list
```

Each fact has one canonical home; the other documents link to it or summarise it.

| Question | Read |
|---|---|
| What the project is | `README.md` |
| Where it is going, and why in that order | `ROADMAP.md` |
| What to do next, and open decisions | `TODO.md` |
| The language contract | `specification/REFERENCE.md` and the `specification/*.ebnf` grammars |
| Code layout and invariants | `specification/ARCHITECTURE.md` |
| The AST shape | `specification/AST.md` |
| The lowering workflow and naming rules | `tests/lowering/README.md` |
| IEC 61499 blocks | `specification/BLOCKS.md` |
| The simulator language | `specification/MATHLANG.md` |
| The real-time host setup | `specification/NIXOS_CONFIG.md` |

---

## Why build this?

- **Open and inspectable** — every part can be read, understood and improved.
- **Safer by design** — built on modern, memory-safe tools instead of decades-old closed ones.
- **Built for fleets** — managing a thousand machines should be as easy as managing one.
- **Test before you touch hardware** — try your program against a simulated machine first.

## Contributing

Ideas, questions and contributions are welcome. Please skim [`ROADMAP.md`](ROADMAP.md) first so we are aligned on what comes next — the editor is the current focus.

## License

Manifold is free software, released under the **GNU Affero General Public License, version 3 only** (`AGPL-3.0-only`). The full text is in [`LICENSE`](LICENSE).

Copyright (C) 2026 the Manifold authors.

In plain words: you may use, study, share and modify Manifold. If you run a modified version as a network service — for example a hosted editor or a fleet-management backend — the AGPL requires you to offer the corresponding source to the people who use it.
