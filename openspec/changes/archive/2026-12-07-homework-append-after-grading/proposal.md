## Why

作业批改后，学生仍可能发现漏交或需要补充新页。当前已批改作业包完全锁定，学生只能等到下一天，导致当天作业不完整。需要在保留上次批改结果的同时，允许学生追加新原图并提示管理员重新批改。

## What Changes

- 已批改作业包允许学生继续追加新的原图页，不再返回 409。
- 新增 `needsRegrade` 状态：追加新页后置为 `true`，管理员重新批改后置为 `false`。
- 上次批改图继续保留并展示，标记为「上次批改」；管理员重新批改时只替换批改图组。
- 新原图以 `createdAt > gradedAt` 区分；学生只能删除这些新页，已参与上次批改的旧原图不可删除。
- 删除最后一张新页后，`needsRegrade` 回到 `false`，作业恢复为已批改，不删除作业包。
- 原图 12 张上限只统计 `original`，批改图不计入。
- 追加和删除都递增 `contentVersion`；管理员基于旧版本提交返回 409。
- 学生和管理员列表显示「待重新批改」及新增页数量 `newOriginalCount`。

## Capabilities

### New Capabilities

无。

### Modified Capabilities

- `homework-photo-review`: 已批改作业支持追加新原图、待重新批改状态、新页删除边界和重新批改流程。

## Impact

- **数据库**：`HomeworkSubmission` 新增 `needsRegrade Boolean @default(false)`。
- **后端**：上传接口允许 graded 追加 original；删除接口允许删除 `createdAt > gradedAt` 的新原图；批改接口将 `needsRegrade` 置 false；响应增加 `newOriginalCount`。
- **前端**：学生页在已批改状态显示追加入口和新页删除按钮；管理员页显示「待重新批改」、新页数量和「上次批改」标识。
- **非目标**：不改变 7 天保留、私有存储、图片压缩、无 ZIP、无文字评语。
