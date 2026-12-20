# 雨后的湖面

[TOC]

## 计算水域面积

圆形湖泊的面积为 $A=\pi r^2$。我们把湖岸分成三段，记录每个观测点的水位[^1]。

$$
V \approx \frac{h}{3}\left(A_1 + A_2 + \sqrt{A_1 A_2}\right)
$$

```python
from math import pi

def area(r: float) -> float:
    # 半径以米计
    return pi * r ** 2
```

```mermaid
flowchart LR
 A[采样] --> B{数据有效？}
 B -->|是| C[(记录)]
 B -->|否| D[重新测量]
 D -.-> A
```

## 一次采样

```mermaid
sequenceDiagram
 participant O as 观测员
 participant S as 水位计
 participant N as 记录本
 O->>S: 读取水位
 S-->>O: 3.2 m
 O->>N: 记下东岸
```

## 水域构成

```mermaid
pie title 湖面分区
 "开阔水面": 62
 "芦苇带": 23
 "浅滩": 15
```

## 观测记录

| 地点 | 水温 | 水深 |
|:---|---:|---:|
| 东岸 | 18 °C | 3.2 m |
| 南湾 | 17 °C | 5.7 m |

[^1]: 数据采自春季的徒步观察。
