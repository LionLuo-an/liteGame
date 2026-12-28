# 第三方组件许可说明

本仓库随源码分发了以下第三方二进制与运行资源。本项目的 GPL-3.0 许可**不适用于**这些第三方组件本身，使用与再分发时须遵守各自上游许可。

## EmulatorJS / @emulatorjs/cores

- 位置：`frontend/public/emulator/core/emulatorjs/`
- 版本：`@emulatorjs/cores` 4.2.3（含各模拟器核心 `.wasm` / `.data`）
- 许可：**GPL-3.0**（见 `frontend/public/emulator/core/emulatorjs/data/cores/package.json`）
- 上游：https://github.com/EmulatorJS/EmulatorJS
- 说明：GPL-3.0 要求分发时保留许可与版权声明、提供相应源码或源码获取方式，并以 GPL-3.0 授权这些组件及其衍生作品。

## Ruffle（Flash 模拟器）

- 位置：`frontend/public/emulator/ruffle/`
- 上游：https://github.com/ruffle-rs/ruffle
- 许可：以 Ruffle 上游仓库声明为准（MIT / Apache-2.0 双许可）。

## 其他依赖

- 前端 npm 依赖：见 `frontend/package-lock.json`
- 后端 Go 依赖：见 `server/go.mod` 与 `server/go.sum`

## 游戏资源

本仓库不包含任何 ROM 或游戏版权资源；游戏包需由使用者自行合法提供。
