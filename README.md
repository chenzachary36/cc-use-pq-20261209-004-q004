# 直播内容复核台

为人工复核节目转录提供队列、时间线、证据和处置历史。应用自带虚构节目及审核员，可从本机录入合成转录。处置结果是工作台内的记录。

## 运行

使用 Node.js 22.23.4、锁定的 Rollup 3.29.5 和 Playwright Core 1.56.0。已安装依赖的环境中可执行：

- `npm start` 打开本地工作台 `http://127.0.0.1:4173`。
- `npm test` 检查收录、案卷、正式凭证、重启及 HTTP 行为。
- `npm run build` 构建按需与整包。使用 `/?delivery=full` 查看整包。
- `npm run acceptance` 用 Chromium 以同一真实浏览器流程分别跑 `split` 与 `full` 两种交付，办理单点争议、迟到旧补证与当前有效补证的对照、范围外引证一致性，并实测冷页直达旧案处置历史的累计脚本传输上限 12 KiB、布局偏移和业务结果。默认使用镜像 Chromium 1194，也可用 `CHROMIUM_EXECUTABLE` 设置路径。

`REVIEW_ARCHIVE` 选择本地档案路径，默认 `.local/review.json`。每份档案由一个本地进程负责。切换审核员是合成演示的一部分。

## 办理

在队列中打开案卷并在时间线选中已有版本。处置前若当前证据片段已修订，须查看新版、再次保存证据。时间线可按秒定位，查看已收到的不同版本或所选版本附近的当前上下文。当前案卷由一人办理，另一人可从相同票面接手；已结案可由当前负责人重新复核。每次正式处置的证据快照可单独下载。收录可处理具有相同标识的新版本，重复的完全相同版本会保留首份，旧版晚到会被忽略。重复提交同一操作编号可得到原回执。

### 单点争议与轮次补证

结案凭证中的每一处引证都可被单独争议：在「处置历史」的凭证卡片上对某条引证点「争议此引证」，登记申请人理由后，案卷经原案回到办理中，审核员直接定位到该引证（时间线高亮「争议起点」），不另开案卷。争议范围固定为被指向的凭证版本与引证；办结争议时，新凭证只能替换这一处引证（可按当前轮补证换版），争议范围外的引证必须与原凭证逐字、逐时段一致，否则返回 `dispute-scope` 冲突。新凭证的 `disputeResolution` 记录调整项、`from/to` 文字与范围、保留项和双方理由；原凭证仍按原版本下载，内容不变。

补证按轮次接收：`clarify` 处置（要求补充说明）形成 `decision-<凭证版本>` 发回补件轮，争议登记形成 `dispute-<DIS编号>` 当前争议轮。「补证接收与轮次辨别」面板提交说明时必须选择所属轮次；属于当前轮的材料标记为「当前轮有效补证」（`usableForCurrent: true`），响应更早轮次、在当前争议轮才到达的迟到说明标记为「上一轮迟到说明 · 不用于当前轮」（`classification: 'previous'`），仍完整留痕并可在处置历史中查阅，但不会进入本轮引证调整；当前轮应有的补证可继续接收。处置历史的「争议与本次调整」「各轮补证说明与辨别结果」按需加载，冷页直接打开从未提过争议的旧案 `#archive/R3` 时，split 交付累计脚本传输不超过 12 KiB（由 `npm run acceptance` 实测断言）。

## 接口

`GET /api/cases` 支持 `phase`、`program`、`owner` 筛选。打开案卷后，`GET /api/cases/R1` 返回票面和当前证据（含 `disputes`、`supplements` 及队列摘要的 `disputeActive`）。`GET /api/cases/R1/export?rev=3` 针对指定正式处置版本下载，未给版本时为最近的一次处置；带争议办结的凭证内含 `decision.disputeResolution`。

新建案卷使用 `POST /api/cases`，提交 `actor`、`request`、`program`、`topic`、`priority`、`note`。在案卷路径下使用 `annotate`、`claim`、`decide`、`reopen`、`dispute`、`supplement` 办理。这些请求均带 `actor`、`request` 和 `base`，其中 `annotate` 带 `choice` 片段编号和版本的数组，其他带 `note`，处置带 `outcome`。`dispute` 额外带 `decisionRev`（被争议凭证的 `caseRev`）和 `citation: { id, rev }`；`supplement` 带 `round`（`decision-<rev>` 或 `dispute-<DIS号>`）与可选 `citation: { id, rev }`，返回的记录含轮次辨别结果。

`/api/programs/garden/captions` 可读取当前片段，支持 `from`（毫秒）、`limit` 和前页给出的 `after`。向同入口提交 `request` 和 `items` 接收片段，条目包含 `id`、`rev`、`start`、`end` 和 `text`。在入口后加片段编号可读取旧版，继续附加 `compare?left=1&right=2` 或 `context?rev=1` 可核对修订或相邻当前片段。
