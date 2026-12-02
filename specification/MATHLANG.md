# Math-lang Specification

This document defines the full operator and notation set for Math-lang, a language whose syntax is mathematical notation.

## Table of Contents

- [Main Operations](#main-operations)
- [Elementary Operations](#elementary-operations)
- [Elementary Functions](#elementary-functions)
- [Trigonometric Functions](#trigonometric-functions)
- [For Loop](#for-loop)
- [Series](#series)
- [Ranges](#ranges)
- [Differentials](#differentials)
- [Integrals](#integrals)
- [Comparisons](#comparisons)
- [Math Constants](#math-constants)
- [Data Types](#data-types)
- [Dimensions](#dimensions)
- [Complex Operations](#complex-operations)
- [Logic Operations](#logic-operations)
- [Set Operations](#set-operations)
- [Matrix Operations](#matrix-operations)
- [Vector Operations](#vector-operations)
- [Vector Calculus](#vector-calculus)
- [Morphology Operations](#morphology-operations)
- [Control Operations](#control-operations)
- [Probability](#probability)
- [Notes](#notes)

---

## Main Operations

| Symbol | Meaning |
|---|---|
| `:=` | variable assignment |
| `↦` | moving scope / anonymous function |
| `∎` | end of variable assignment |
| `#` | comment |
| `[unit]` | annotate with dimension |
| `@` | expose variable as logging output |

### Examples

Exposing the result of a moving-scope pipeline as a logging output:

```
@(x, y)
x := ℝ¹ := 3
    ↦ x ⋅ 3
    ↦ y
    ↦ y / 2 ∎
```

A pipeline using `$` to refer to the value piped in from the previous step:

```
x := ℝ¹ := 3        # Assign to 3
    ↦ $ ⋅ 3         # Multiply with 3
    ↦ $ / 2 ∎       # Divide by 2
```

Exposing a matrix variable, assigned to the identity matrix:

```
@x
x := ℝ²ˣ² := I ∎
```

Indexed assignment into a matrix element (row 2, column 1):

```
x₍₂₎₍₁₎ := 2 ∎
```

---

## Elementary Operations

| Symbol | Meaning |
|---|---|
| `+` | addition |
| `-` | subtraction |
| `⋅` | multiplication |
| `/` | division |
| `%` | modulus |

---

## Elementary Functions

| Symbol | Meaning |
|---|---|
| `√()` | square root |
| `⌈x⌉` | ceiling |
| `⌊x⌋` | floor |
| `exp` | exponential |
| `log` | logarithm |
| `ln` | natural logarithm |
| `\|x\|` | absolute value |
| `mod` | modulus |

---

## Trigonometric Functions

| Standard | Reciprocal | Inverse | Hyperbolic |
|---|---|---|---|
| `sin` | `sec` | `arcsin` | `sinh` |
| `cos` | `csc` | `arccos` | `cosh` |
| `tan` | `cot` | `arctan` | `tanh` |
| | | `arcsec` | `coth` |
| | | `arccsc` | |
| | | `arccot` | |

---

## For Loop

| Notation | Meaning |
|---|---|
| `{x ∈ X \| x > 0}` | item-iteration with collection |
| `{x ∈ [1, 5]}` | loop over static range with collection |

---

## Series

| Symbol | Meaning |
|---|---|
| `∑` | summation |
| `∏` | multiplication |
| `min` | minimum |
| `max` | maximum |

Summation over a static range:

```
{∑ : [1, 5]}
    ↦ i
```

---

## Ranges

| Notation | Meaning |
|---|---|
| `[a, b]` | maps to `a ≤ x ≤ b` |
| `[a, b)` | maps to `a ≤ x < b` |
| `(a, b]` | maps to `a < x ≤ b` |
| `(a, b)` | maps to `a < x < b` |

---

## Differentials

| Notation | Meaning |
|---|---|
| `∂ₓ` | single derivative over x |
| `∂ₓₓ` | double derivative over x |
| `∂ⱼₖₗ` | single derivative over j, k, l |
| `∂ₛ ∂ₜ ∂ᵤ` | single derivative over s, t, u |

```
r := ∂ₛ ∂ₜ ∂ᵤ ( s² + t² + u² ) ∎
```

---

## Integrals

| Notation | Meaning |
|---|---|
| `ₐ∫ᵇ` | single integral |
| `ₐ∫ᵇ ₘ∫ⁿ` | double integral |
| `ₐ∫ᵇ ₘ∫ⁿ ᵥ∫ʷ` | triple integral |

```
r := ƒ := x² + y² + z² ∎

a := ℝ¹ := 1∎
b := ℝ¹ := 1∎
m := ℝ¹ := 1∎
n := ℝ¹ := 1∎
v := ℝ¹ := 1∎
w := ℝ¹ := 1∎

p := ₐ∫ᵇ ₘ∫ⁿ ᵥ∫ʷ (r) dx dy dz
    ↦ c
    ↦ c * 2 ∎
```

---

## Comparisons

| Symbol | Meaning |
|---|---|
| `≤` | less than or equal to |
| `≥` | greater than or equal to |
| `<` | less than |
| `>` | greater than |
| `=` | equal to |

---

## Math Constants

| Symbol | Meaning |
|---|---|
| `π` | pi |
| `e` | Euler's number |
| `ɸ` | golden ratio |
| `δₛ` | silver ratio |
| `j` | imaginary number |

---

## Data Types

| Symbol | Meaning |
|---|---|
| `ℝⁿ` | number |
| `ℝᵐˣⁿ` | array |
| `ƒ` | function |

---

## Dimensions

Variables can be annotated with a physical unit:

```
a := ℝ¹ [Volt]   := 1     ∎
b := ℝ¹ [Ampere] := 1     ∎
c := ℝ¹ [Watt]   := a ⋅ b ∎
```

---

## Complex Operations

| Symbol | Meaning |
|---|---|
| `Im` | imaginary part |
| `Re` | real part |
| `arg` | argument |
| `*` | complex conjugate |
| `𝑖` | complex number |

---

## Logic Operations

| Symbol | Meaning |
|---|---|
| `⊥` | false |
| `⊤` | true |
| `¬` | not |
| `∧` | and |
| `⊼` | nand |
| `∨` | or |
| `⊽` | nor |
| `⊻` | xor |
| `⇒` | imply |
| `⇏` | nimply |
| `⇔` | xnor |
| `{` | declaration of piecewise-defined function |
| `→` | imply statement |

### Piecewise functions

```
x := {5, y < 0,
     {10, y = 0,
     {15, y > 0, ∎
```

With a catch-all branch:

```
x := {5, y < 0,
     {10, otherwise, ∎
```

### If–elif–else as guarded conjunctions

```
# example of if-elif-else statement
P := ⊥∎
Q := ⊤∎
(P →
    x := 10 ⋅ 1∎) ∧
(¬P∧Q →
    x := 10 ⋅ 2∎) ∧
(¬P∧¬Q →
    x := 10 ⋅ 3∎)
```

---

## Set Operations

| Symbol | Meaning |
|---|---|
| `∈` | linear search if element is in array |
| `∉` | linear search if element is not in array |
| `⊂` | check for each element in the left set if it exists in the right set |
| `⊄` | check for each element in the left set if it exists in the right set; return on the first non-existing hit |
| `⋂` | if an element exists in both sets, put it in the resulting set |
| `⋃` | always put elements of both sets in the resulting set; skip duplicates |
| `∖` | check for each element in the left set if it does not exist in the right set; put it in the resulting set |
| `∆` | symmetric difference; maps to `(A \ B) ⋃ (B \ A)` |

```
c := (A ⋃ B)
    ↦ {x ∈ $ | x > 2} ∎
```

---

## Matrix Operations

| Symbol | Meaning |
|---|---|
| `+` | addition |
| `-` | subtraction |
| `⋅` | multiplication |
| `/` | division |
| `ᵀ` | transpose |
| `⁻¹` | inverse of matrix |
| `⁺` | pseudo-inverse; maps to `(AᵀA)⁻¹ Aᵀ` \| `Aᵀ(AAᵀ)⁻¹` |
| `\|A\|` | determinant |
| `‖A‖` | matrix norm; compute `AᵀA`, find the largest positive eigenvalue, square it |
| `ᴴ` | Hermitian matrix |
| `I` | identity matrix |
| `tr()` | trace |
| `span()` | span |
| `Ad()` | Adjoint |
| `ad()` | adjoint |
| `J()` | Jacobian |
| `H()` | Hessian |
| `as()` | skew-symmetric part of matrix |

---

## Vector Operations

| Symbol | Meaning |
|---|---|
| `+` | addition |
| `-` | subtraction |
| `⋅` | multiplication |
| `/` | division |
| `∙` | dot product; maps to `vᵀu` |
| `●` | inner product; maps to `vᴴu` |
| `⨯` | cross product; maps to `uvᵀ` |
| `⨂` | outer product; maps to `uvᴴ` |
| `∧` | wedge operator; maps to `u⊗v - v⊗u` |
| `‖v‖` | vector norm; square root of the sum of squared vector elements |
| `^` | unit vector; maps to `v/‖v‖` |
| `˜` | vector to skew matrix |
| `mexp()` | matrix exponential; special case for twists only |

---

## Vector Calculus

| Symbol | Meaning |
|---|---|
| `∇f` | gradient |
| `∇⋅f` | divergence |
| `∇⨯f` | curl |
| `∆` | Laplace operator |

---

## Morphology Operations

| Symbol | Meaning |
|---|---|
| `⊕` | erosion |
| `⊖` | dilation |
| `∘` | opening |
| `•` | closing |
| `⊗` | thickening |
| `⊘` | thinning |
| `⊙` | hit-or-miss |
| `⊛` | skeleton |
| `⊚` | pruning |
| `⦼` | granulometry |
| `⦸` | conditional bisectors |
| `⦾` | black bottom-hat transform |
| `⦿` | white top-hat transform |

---

## Control Operations

| Symbol | Meaning |
|---|---|
| `𝓛` | Laplace operation; maps an equation to a Runge-Kutta equation |
| `𝓩` | discrete transform; maps an equation to a difference equation |
| `𝓣` | trajectory generator; maps an argument to an n-th order polynomial trajectory |

```
x := 𝓛(
    (s + 1) /
    (s² + s¹ + 1)
) ∎

x := 𝓩(
    (s + 1) /
    (s² + s¹ + 1)
) ∎
```

---

## Probability

| Symbol | Meaning |
|---|---|
| `V(X)` | variance |
| `σ(X)` | standard deviation |
| `σ(X, Y)` | covariance |
| `ρ(X, Y)` | correlation |

---

## Notes

- The dot product is a particular case of the inner product for real Euclidean spaces, while the inner product can be defined on more abstract spaces, including complex spaces and function spaces.
- The cross product is an attempt to implement a product in three-dimensional vector space, but it loses the commutative property of multiplication. The outer product, by contrast, assigns a matrix to two vectors of arbitrary size.
