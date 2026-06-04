# ai-git-mcp — Design Spec

**Date:** 2026-06-04
**Status:** Approved for planning

## 1. Mục tiêu

Tái hiện toàn bộ chức năng của [`ai-git-fish`](https://github.com/DucTam2411/ai-git-fish)
(workflow `aicommit` / `aibranch` / `aipr` + tích hợp Leantime) dưới dạng **một MCP server**,
để Claude Code và Codex chỉ cần import là dùng được — không phụ thuộc fish shell, không gọi
DeepSeek.

### Nguyên tắc cốt lõi

MCP **không chứa AI**. Mọi tool là deterministic. Phần "sinh chữ" (commit message,
PR title/body, branch slug) do chính agent (Claude/Codex) làm — agent đọc diff/ticket qua
tool rồi nhét text vào tool kế tiếp. Agent hiểu code hơn DeepSeek, và tránh trả tiền AI 2 lần.

### Giữ nguyên 100% chức năng gốc

Không bỏ bất kỳ tính năng nào của repo gốc. Bê trọn:
- Cả 3 workflow `aicommit` / `aibranch` / `aipr`.
- Block markdown PR-ready (heading có link + `<details>` mô tả ticket).
- Decode HTML entity (gồm tiếng Việt: à/á/ô/ù...).
- Status label cho ticket.
- Ticket context để feed vào prompt commit/PR.

## 2. Kiến trúc

```
Agent (Claude/Codex)  ──gọi tool──>  ai-git-mcp (stdio)  ──>  git / gh CLI
        │                                   │
        └── sinh text (commit/PR/slug)      └──> Leantime JSON-RPC (/api/jsonrpc)
```

- **Runtime:** TypeScript + `@modelcontextprotocol/sdk`, transport **stdio**.
- **Git/gh:** wrapper qua `child_process` (yêu cầu `git` + `gh` có trong PATH).
- **Leantime:** JSON-RPC tại `POST {BASE}/api/jsonrpc`, header `x-api-key`,
  method `leantime.rpc.tickets.tickets.getAll`. Lọc ticket theo `editorId == LEANTIME_USER_ID`.

### Cấu trúc project

```
ai-git-mcp/
  src/
    index.ts      # bootstrap MCP server, đăng ký tools + prompts
    leantime.ts   # JSON-RPC client (port từ repo gốc)
    tickets.ts    # list/get/format ticket (stripHtml, decodeEntities, statusLabel, markdown block)
    git.ts        # wrapper git + gh qua child_process
    slug.ts       # slugify headline → branch slug
  test/           # vitest
  package.json  tsconfig.json  README.md
```

### Config (env)

| Biến | Ý nghĩa |
|-|-|
| `LEANTIME_BASE_URL` | URL Leantime, vd `https://leantime.example.com` |
| `LEANTIME_API_KEY` | API key (gửi qua header `x-api-key`) |
| `LEANTIME_USER_ID` | User id dạng số, để lọc ticket của tôi |
| `LEANTIME_PICK_LIMIT` | (tùy chọn) số ticket tối đa khi list, mặc định 30 |

## 3. Working directory

Mỗi git tool nhận param tùy chọn `repo_path`, mặc định `process.cwd()` (= thư mục agent khởi
chạy server). Tool kiểm tra đó là git repo hợp lệ trước khi chạy, báo lỗi rõ nếu không.

## 4. Tool surface (9 tools)

### Leantime

**`leantime_list_my_tickets`**
- Params: `{ limit?: number = 30 }`
- Trả: mảng `{ id, headline, statusLabel, projectName, dueDate, url }`, lọc
  `editorId == LEANTIME_USER_ID`, sort id giảm dần (mới nhất trước). Thay cho fzf picker —
  agent in danh sách cho user chọn.

**`leantime_get_ticket`**
- Params: `{ id: string | number }`
- Trả: `{ id, headline, description (đã strip HTML), statusLabel, url, markdown }`.
  `markdown` là block PR-ready để nhúng vào PR body.

### Git

**`git_status`**
- Params: `{ repo_path?: string }`
- Trả: `{ branch, ahead, behind, staged: string[], unstaged: string[] }`. Agent dùng để định
  hướng và parse ticket id từ tên branch (convention `type/<id>-<slug>`).

**`git_staged_diff`**
- Params: `{ repo_path?: string, max_bytes?: number }`
- Trả: `{ diff, files: {path, status}[], isEmpty }` của `git diff --cached`. Cắt theo
  `max_bytes` nếu diff quá lớn (kèm cờ truncated).

**`git_commit`**
- Params: `{ message: string, repo_path?: string }`
- Check có staged changes → `git commit -m <message>` → `{ sha, shortStat }`. Báo lỗi rõ nếu
  không có gì staged.

**`git_create_branch`**
- Params: `{ type?: string = "feat", ticket_id: string | number, slug?: string, repo_path?: string }`
- Thiếu `slug` thì fetch headline ticket → slugify. Tạo branch `type/<id>-<slug>`
  (`git switch -c`), hoặc switch nếu đã tồn tại. Trả `{ branch, created: boolean }`.

**`git_log_for_pr`**
- Params: `{ base?: string, repo_path?: string }`
- Trả danh sách commit kể từ base branch: `{ sha, subject, body }[]`. Nếu thiếu `base`, tự
  suy ra base mặc định (`origin/HEAD` hoặc `main`/`master`). Feed cho agent viết PR body.

**`git_create_or_update_pr`**
- Params: `{ title, body, ticket_id?, base?, draft?: boolean, repo_path? }`
- Push branch (`git push -u origin HEAD`) → nếu có `ticket_id` thì nối block markdown ticket
  vào cuối body → phát hiện PR đã tồn tại cho branch hiện tại → `gh pr edit` (update) hoặc
  `gh pr create` (mới). Trả `{ url, number, action: "created" | "updated" }`.

**`git_undo_last_commit`**
- Params: `{ repo_path?: string }`
- `git reset --soft HEAD~1` — gỡ commit cuối nhưng giữ nguyên thay đổi (staged). An toàn,
  không mất code. Trả `{ undoneSha, message }`.

## 5. MCP Prompts (slash command)

3 prompt, mỗi cái trả về "kịch bản" hướng dẫn agent chạy đúng chuỗi tool. Trong Claude Code
hiện thành slash command `/ai-git:<name>`.

| Prompt | Arg | Kịch bản |
|-|-|-|
| `aicommit` | `hint?` | "Gọi `git_staged_diff` → viết Conventional Commit (theo hint nếu có) → `git_commit`" |
| `aibranch` | `type?` | "Gọi `leantime_list_my_tickets` → cho user chọn → `git_create_branch`" |
| `aipr` | `hint?` | "Gọi `git_status` + `git_log_for_pr` → viết title/body (theo hint) → `git_create_or_update_pr` (kèm ticket_id parse từ branch nếu có)" |

**Lưu ý tương thích:** Claude Code support đầy đủ MCP prompts → slash command. Codex hỗ trợ
chắc chắn ở phần **tools**; prompt/slash của MCP bên Codex không đồng đều theo version — ở
Codex user có thể nói "chạy aicommit" và agent vẫn gọi đúng tools. README sẽ note rõ.

## 6. Mapping 3 workflow gốc

- `aicommit` → `git_staged_diff` → (agent viết msg) → `git_commit`
- `aibranch` → `leantime_list_my_tickets` → (user chọn) → `git_create_branch`
- `aipr` → `git_status` + `git_log_for_pr` → (agent viết title/body) → `git_create_or_update_pr`

## 7. Error handling

Mỗi tool catch lỗi → trả MCP `isError` content với message rõ ràng:
- Thiếu env Leantime → "LEANTIME_BASE_URL / LEANTIME_API_KEY missing".
- `repo_path` không phải git repo → báo rõ.
- Staged rỗng khi commit → hướng dẫn agent stage trước.
- `gh` chưa auth / không có remote → surface stderr của gh.
- Lỗi shell → kèm exit code + stderr.

## 8. Testing (vitest)

Unit test phần thuần logic:
- `slugify` (dấu tiếng Việt, ký tự đặc biệt, độ dài).
- `stripHtml` + `decodeEntities` (entity tiếng Việt, `&amp;` decode cuối).
- Ráp tên branch `type/<id>-<slug>`.
- Parse PR-existence và suy ra base branch.
- Format markdown block ticket.

Phần chạm git/gh/Leantime: mock `child_process` + `fetch`.

## 9. Phân phối

Build ra `dist/`, có `bin` entry, chạy qua `node dist/index.js`. README kèm snippet config:

**Claude Code** (`.mcp.json` hoặc `claude mcp add`):
```json
{ "mcpServers": { "ai-git": {
  "command": "node", "args": ["/path/ai-git-mcp/dist/index.js"],
  "env": { "LEANTIME_BASE_URL": "...", "LEANTIME_API_KEY": "...", "LEANTIME_USER_ID": "..." }
}}}
```

**Codex** (`~/.codex/config.toml`):
```toml
[mcp_servers.ai-git]
command = "node"
args = ["/path/ai-git-mcp/dist/index.js"]
env = { LEANTIME_BASE_URL = "...", LEANTIME_API_KEY = "...", LEANTIME_USER_ID = "..." }
```

## 10. Out of scope (YAGNI)

- Không gọi LLM trong MCP (agent tự lo).
- Không hỗ trợ ticket tracker khác ngoài Leantime.
- Không tự stage file (`git_stage`) hay `git_amend` — đã loại ở vòng brainstorm.
- Không fzf/TUI — việc chọn ticket do agent + user làm qua hội thoại.
