# The Lake After Rain

## Sizing the water

A round lake covers an area of $A=\pi r^2$. We split the shore into three stretches and logged the water level at each stop[^1].

$$
V \approx \frac{h}{3}\left(A_1 + A_2 + \sqrt{A_1 A_2}\right)
$$

```python
from math import pi

def area(r: float) -> float:
    # radius in metres
    return pi * r ** 2
```

```mermaid
flowchart LR
 A[Sample] --> B{Valid?}
 B -->|yes| C[(Record)]
 B -->|no| D[Measure again]
 D -.-> A
```

## One round of sampling

```mermaid
sequenceDiagram
 participant O as Observer
 participant S as Gauge
 participant N as Notebook
 O->>S: Read the level
 S-->>O: 3.2 m
 O->>N: Note the east shore
```

## What the water is made of

```mermaid
pie title Lake zones
 "Open water": 62
 "Reeds": 23
 "Shallows": 15
```

## Field notes

| Place | Temperature | Depth |
|:---|---:|---:|
| East shore | 18 °C | 3.2 m |
| South bay | 17 °C | 5.7 m |

[^1]: Data from a spring walk around the shore.
