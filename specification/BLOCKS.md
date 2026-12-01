# IEC 61499 event function blocks

This editor includes the following predefined event-function-block interfaces in the holon
COMPOSITE diagram palette. The entries follow the supplied `event_helpers.txt` reference
(IEC 61499-1:2012, Annex A, Table A.1). They are interface metadata for diagram composition;
this editor does not execute their event-processing behaviour. Runtime execution, timer handling,
state retention and resource-lifecycle integration belong to the eventual runtime.

| Block | Rough operation |
| --- | --- |
| `E_SPLIT` | Emits multiple output events when its input event occurs. The editor starts with `EO1` and `EO2` as the visible outputs. |
| `E_MERGE` | Emits one output event when any of its input events occurs. |
| `E_REND` | Waits for both input events before emitting the synchronized output; a reset event clears the wait state. |
| `E_PERMIT` | Forwards its input event only while the Boolean `PERMIT` input is true. |
| `E_SELECT` | Selects one of two input events using Boolean `G`. |
| `E_SWITCH` | Routes one input event to one of two output events using Boolean `G`. |
| `E_DELAY` | Emits an event after `DT`; `STOP` cancels a pending delay. |
| `E_RESTART` | Emits cold-start, warm-start and (where supported) stop lifecycle events. |
| `E_CYCLE` | Emits an event periodically at interval `DT` until stopped. |
| `E_TRAIN` | Emits a finite train of `N` events at interval `DT` and reports its current count as `CV`. |
| `E_TABLE` | Emits a finite event sequence using successive time intervals from `DT` (an `array[*] of time`). |
| `E_N_TABLE` | Like `E_TABLE`, but emits each sequence event on a separate output port. The editor shows `EO0` through `EO3`. |
| `E_SR` | Event-driven set/reset bistable: `S` sets `Q`; `R` clears `Q`. |
| `E_RS` | Event-driven reset/set bistable. Its event-driven implementation is identical to `E_SR`; it does not impose set/reset dominance when both events occur. |
| `E_D_FF` | Samples Boolean `D` on the `CLK` event and stores it in `Q`. |
| `E_R_TRIG` | Emits an event on a FALSE-to-TRUE transition of `QI`, sampled with `EI`. |
| `E_F_TRIG` | Emits an event on a TRUE-to-FALSE transition of `QI`, sampled with `EI`. |
| `E_CTU` | Event-driven up-counter: `CU` increments `CV`, `R` resets it, and `Q` indicates whether `CV` has reached `PV`. |

## Interface notes

- Event ports are shown in the upper part of each block symbol; data ports are shown below.
- `manage` is used as the event type for these predefined event ports in the editor's current
  interface model.
- `DT` is `time`; `N`, `PV` and `CV` are `uint`; Boolean control/state pins are `bool`.
- `DT` on `E_TABLE` and `E_N_TABLE` is declared as `array[*] of time`, an open array of time intervals.
  The eventual runtime determines the concrete bounds and storage representation.
- The source reference describes `E_SPLIT` as supporting at least two outputs and `E_N_TABLE` as
  allowing additional outputs depending on implementation. The current editor palette exposes a
  fixed initial set of output pins; configurable port counts are a runtime/editor extension.
