# Tasks

## 1. 数据模型与后端状态

- [x] 1.1 为 `HomeworkSubmission` 增加 `needsRegrade Boolean @default(false)`，运行 `prisma generate` 和 `db push` 并确认字段存在
- [x] 1.2 在提交视图中计算并返回 `newOriginalCount`；运行服务测试验证无批改时为 0、追加后计数正确
- [x] 1.3 修改追加逻辑：已批改可追加 original，原图上限 12，递增版本并置 `needsRegrade=true`；运行测试验证旧批改图不丢

## 2. 删除与重新批改

- [x] 2.1 限制学生只删除 `createdAt > gradedAt` 的原图；运行测试验证旧原图删除返回 403/409
- [x] 2.2 删除最后一张新页时置 `needsRegrade=false` 且保留作业包；运行测试验证
- [x] 2.3 重新批改时置 `needsRegrade=false`、更新 `gradedAt`、递增版本；运行测试验证旧批改图被替换、原图和 `expiresAt` 不变
- [x] 2.4 管理员旧 `contentVersion` 提交返回 409；运行测试验证冲突路径

## 3. 学生前端

- [x] 3.1 已批改作业显示追加入口和新页删除按钮；验证只能删除新页
- [x] 3.2 显示「待重新批改」、新增页数量和「上次批改」标识；验证追加后状态实时更新

## 4. 管理员前端

- [x] 4.1 增加「待重新批改」筛选和徽标，显示 `newOriginalCount`
- [x] 4.2 批改详情标记旧批改图为「上次批改」，确认文案说明原图保留

## 5. 验证与部署

- [x] 5.1 运行后端测试、`tsc` 和前端 build，全部通过
- [x] 5.2 API 测试：追加、删除边界、重批、版本冲突、过期清理
- [x] 5.3 Playwright：学生批改后追加 → 管理员待重新批改 → 重批 → 学生查看
- [x] 5.4 部署生产并冒烟验证，提交推送并确认工作区干净
