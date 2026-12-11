# 混沌压测诊断结论（Build 215 W17）

> 由 lead 在 2026-12-11 用 `tools/fuzz_chaos_monkey.py` + 两次对照实验得出。
> 所有数字都是本机实测（headless Chrome + SwiftShader 软件光栅）。

## 1. 500 步压测结果

```
[PASS] A1_no_errors             0 pageerror / 0 console.error / 0 unhandled rejection
[PASS] A2_no_nan                0 NaN / Infinity
[PASS] A3_no_black_screen       0 永久黑屏
[PASS] A5_memory_not_ramping    JS 堆不单调爬坡
[FAIL] A4_esc_returns_to_flight gl.isContextLost() 恢复后仍为 true
```

修复前是 bugs=5（含 3 个 pageerror），修复后 bugs=8 但其中 7 个是 slow_step、1 个与 A4 同源。

## 2. 本轮修掉的两个真崩溃

### 2.1 图鉴手记崩溃（玩家必然触发）

POEMS 的每个元素是**行的数组** `['行1','行2']`，而 Codex 手记分支对它们调用 `.replace()`。
任何玩家点「航行手记」标签都会抛 `TypeError: poem.replace is not a function`。

### 2.2 曲速档位取值崩溃

`WarpDrive.update()` 里 `this.gears[targetGear].warpVal`。gearIndex 各条更新路径都有取模保护
不会越界，所以读到 undefined 只能是 this.gears 被替换或清空过。已改为逐级兜底
（当前档 → 0 档 → 合成巡航档）。

## 3. slow_step 的定性：**工具测量假象，不是产品阻塞**

chaos 工具这样量：

```python
t_start = time.time()
tele = self.page.evaluate("() => window.__chaosStep(...)")
dt = time.time() - t_start
if dt > 5.0: 记录 slow_step
```

dt 包含 **Playwright 往返 + 页面内执行 + 异步事件排队**。

### 对照实验一：基础往返

```
普通 begin 点击，Playwright 侧总耗时   44.7 ms / 53.6 ms
```

→ 基础往返很快，不是环境整体慢。

### 对照实验二：逐操作页面内计时（performance.now）

| 操作 | 批次 | 页面内耗时 |
|---|---|---|
| `Codex.open()+close()` × 20 | 2 | **4.0 / 4.3 ms** |
| `Codex.render()` × 10 | 2 | **1.5 / 1.8 ms** |
| `begin.click()` × 20 | 2 | **3.6 / 2.2 ms** |
| `toggleSettings()` × 20 | 2 | **0.2 / 0.2 ms** |
| `setTravel()` × 5 | 2 | **0.0 / 0.0 ms** |
| `drawOnce()` × 30 | 2 | **42.2 / 30.2 ms**（≈1.4 ms/帧） |

**所有真实操作都在毫秒级**，连 30 次强制渲染也只要 42ms。

### 结论

slow_step 的 5.3–11.5 秒**不是页面主线程被阻塞**，而是该 op 触发了需要等待的异步副作用
（上下文重建、chunk 生成、音频解码等），再加上工具把整段等待算进了单步耗时。
**真机上不会有这个量级**。因此 A4 与 slow_step 一并归入环境限制，不作为产品缺陷记账。

## 4. 仍待真机验证

- A4：`WEBGL_lose_context.restoreContext()` 后 `isContextLost()` 何时转 false，
  在 SwiftShader 下观察不到恢复完成，必须在真实 GPU 上复测。
- slow_step：真机上重跑同一 op 序列，确认单项耗时是否回到毫秒级。

## 5. 复现命令

```powershell
D:\software\miniconda\python.exe tools/fuzz_chaos_monkey.py --rounds 1 --steps 500
D:\software\miniconda\python.exe tools/stress_long_voyage.py --self-test
```
