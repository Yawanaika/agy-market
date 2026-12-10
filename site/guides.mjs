/**
 * Bilingual topical guides for the AGY Market Web Storefront:
 *  - /guides/ (and /zh/guides/) index
 *  - /guides/capabilities/ — Static capability labels & red-line security scanner
 *  - /guides/troubleshooting/ — Diagnostics, MCP errors, runtime checks & mirror routing
 *  - /guides/workflows/ — Custom catalogs, daily GitHub sync, presets & WebDAV/Gist backup
 */

const esc = (s) =>
  String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

export const GUIDES = [
  {
    slug: 'capabilities',
    badge: { en: 'Security', zh: '安全与审计' },
    title: {
      en: 'Static Capability Labels & Red-Line Scanner',
      zh: '静态能力权限标签与红线风险详解',
    },
    summary: {
      en: 'How AGY Market inspects plugin code before installation, what each capability badge means, and how --ignore-scripts and NEEDS_CONFIRMATION protect your workspace.',
      zh: '了解 AGY Market 如何在装前扫描插件源码、10 类能力标签的真实含义，以及 --ignore-scripts 与二次确认机制如何保护本机安全。',
    },
    sections: {
      en: [
        {
          heading: 'Why Static Capability Disclosure?',
          body: '<p>Installing a Google Antigravity plugin runs local JavaScript/TypeScript or MCP server binaries under your OS user account. Before you approve an installation, AGY Market statically scans the bundle for high-signal API patterns and surfaces concise badges alongside any high-risk combinations ("red lines").</p>',
        },
        {
          heading: 'All 10 Capability Labels',
          body: `<div class="table-wrap"><table>
<thead><tr><th>Badge</th><th>Risk Level</th><th>What It Detects</th></tr></thead>
<tbody>
<tr><td><code>shell</code></td><td>High</td><td>Spawning local processes via <code>child_process</code>, <code>exec</code>, <code>spawn</code>, or shell scripts.</td></tr>
<tr><td><code>fs-write</code></td><td>High</td><td>Writing, modifying, or deleting local files via <code>fs.writeFile</code>, <code>rmSync</code>, etc.</td></tr>
<tr><td><code>credentials</code></td><td>High</td><td>Reading tokens, SSH keys, keychains, <code>.env</code> secrets, or auth headers.</td></tr>
<tr><td><code>dynamic-code</code></td><td>High</td><td>Dynamic evaluation such as <code>eval()</code>, <code>new Function()</code>, or dynamic <code>vm</code> execution.</td></tr>
<tr><td><code>network</code></td><td>Standard</td><td>Outbound HTTP/HTTPS/WebSocket requests via <code>fetch</code>, <code>http</code>, <code>https</code>, or <code>net</code>.</td></tr>
<tr><td><code>fs-read</code></td><td>Standard</td><td>Reading files or directory listings on disk.</td></tr>
<tr><td><code>env</code></td><td>Standard</td><td>Reading environment variables via <code>process.env</code>.</td></tr>
<tr><td><code>hooks</code></td><td>Standard</td><td>Declaring Antigravity lifecycle hooks in <code>hooks.json</code>.</td></tr>
<tr><td><code>mcp-server</code></td><td>Standard</td><td>Bundling one or more MCP servers in <code>mcp_config.json</code>.</td></tr>
<tr><td><code>mcp-app</code></td><td>Standard</td><td>Rendering an interactive SEP-1865 MCP App side-pane or full-page UI.</td></tr>
</tbody>
</table></div>`,
        },
        {
          heading: 'Red-Line Combinations & Guardrails',
          body: `<ul>
<li><b>Credentials + Network</b>: Could transmit local secrets to a remote server. Always inspect the source repository before installing.</li>
<li><b>Shell + Dynamic Code</b>: Elevated remote-code-execution surface. Verify author trust and lock versions.</li>
<li><b>Default <code>--ignore-scripts</code></b>: npm lifecycle scripts (<code>preinstall</code> / <code>postinstall</code>) are disabled by default unless you explicitly opt in.</li>
<li><b>One-Time <code>NEEDS_CONFIRMATION</code></b>: When an AI agent invokes mutating actions (<code>install</code>, <code>update</code>, <code>uninstall</code>, <code>restore_backup</code>, <code>rollback_snapshot</code>, <code>apply_preset</code>), AGY Market issues a SHA-256 bound challenge that requires explicit user approval.</li>
</ul>`,
        },
      ],
      zh: [
        {
          heading: '为什么要做装前静态能力披露？',
          body: '<p>安装 Google Antigravity 插件意味着在你的本机用户权限下运行第三方代码或 MCP 服务进程。AGY Market 会在安装前静态扫描插件代码的高信号 API 调用，展示 10 类清晰的能力标签，并对高危权限组合给出「红线提示」。</p>',
        },
        {
          heading: '10 类能力标签说明',
          body: `<div class="table-wrap"><table>
<thead><tr><th>标签</th><th>风险级别</th><th>静态检测内容</th></tr></thead>
<tbody>
<tr><td><code>shell</code>（执行命令）</td><td>高风险</td><td>通过 <code>child_process</code>、<code>exec</code>、<code>spawn</code> 等调用本机命令行。</td></tr>
<tr><td><code>fs-write</code>（写入文件）</td><td>高风险</td><td>写入、修改或删除磁盘文件（<code>writeFile</code>、<code>rmSync</code> 等）。</td></tr>
<tr><td><code>credentials</code>（凭据/密钥）</td><td>高风险</td><td>访问 Token、SSH 密钥、系统钥匙串或认证凭据相关路径。</td></tr>
<tr><td><code>dynamic-code</code>（动态执行）</td><td>高风险</td><td>使用 <code>eval()</code>、<code>new Function()</code> 或 <code>vm</code> 动态执行代码。</td></tr>
<tr><td><code>network</code>（网络访问）</td><td>常规</td><td>发起 HTTP/HTTPS/WebSocket 等外部网络请求。</td></tr>
<tr><td><code>fs-read</code>（读取文件）</td><td>常规</td><td>读取本地文件或遍历目录。</td></tr>
<tr><td><code>env</code>（环境变量）</td><td>常规</td><td>读取 <code>process.env</code> 环境变量。</td></tr>
<tr><td><code>hooks</code>（生命周期钩子）</td><td>常规</td><td>通过 <code>hooks.json</code> 注册 Antigravity 宿主钩子。</td></tr>
<tr><td><code>mcp-server</code>（MCP 服务）</td><td>常规</td><td>在 <code>mcp_config.json</code> 中提供本地或远程 MCP 工具服务。</td></tr>
<tr><td><code>mcp-app</code>（MCP App 面板）</td><td>常规</td><td>内置 SEP-1865 交互式侧边栏 / 全页可视化面板。</td></tr>
</tbody>
</table></div>`,
        },
        {
          heading: '红线组合与安全护栏',
          body: `<ul>
<li><b>凭据 + 网络（credentials + network）</b>：存在将本地敏感凭据外发到远端的潜在路径，安装前请务必核实仓库来源。</li>
<li><b>执行命令 + 动态执行（shell + dynamic-code）</b>：权限面较大，建议只安装来源透明、维护活跃的插件。</li>
<li><b>默认禁用 npm 构建脚本（<code>--ignore-scripts</code>）</b>：阻止恶意包在 <code>npm install</code> 阶段静默执行 <code>postinstall</code>。</li>
<li><b>一次性 <code>NEEDS_CONFIRMATION</code> 二次确认</b>：AI Agent 调用安装、更新、卸载、恢复备份、快照回滚或应用预设时，必须先向用户展示风险并获得明确同意后携带一次性 <code>challenge_id</code> 重试。</li>
</ul>`,
        },
      ],
    },
  },
  {
    slug: 'troubleshooting',
    badge: { en: 'Diagnostics', zh: '排错与诊断' },
    title: {
      en: 'Troubleshooting & Runtime Compatibility Guide',
      zh: '常见问题排错与运行环境兼容性指南',
    },
    summary: {
      en: 'Fix MCP startup errors (initialize: EOF), missing runtime binaries (node/uvx/python3), duplicate plugin names, symlink issues, and slow downloads in CN networks.',
      zh: '快速排查 MCP 启动报 initialize: EOF、缺少 node/uvx/python3 运行时、插件重名静默丢弃、软链接失效以及国内网络拉取缓慢等问题。',
    },
    sections: {
      en: [
        {
          heading: '1. MCP Server Failed: "calling initialize: EOF"',
          body: `<p>This error means the MCP server process exited immediately before completing the stdio JSON-RPC handshake. Check the three most common causes:</p>
<ul>
<li><b>Missing build output</b>: Run <code>npm run build</code> inside the plugin directory so <code>dist/mcp/server.js</code> exists.</li>
<li><b>Missing dependencies</b>: Run <code>npm install</code> if <code>node_modules/</code> is absent.</li>
<li><b>Symlinked plugin entrypoint</b>: Ensure entrypoint guards resolve symlinks with <code>fs.realpathSync()</code> (AGY Market's diagnostics automatically checks missing entrypoints &amp; broken symlinks).</li>
</ul>`,
        },
        {
          heading: '2. Missing Runtime Binaries & Node Version Mismatches',
          body: `<p>AGY Market's compatibility checker inspects every plugin's <code>package.json</code> (<code>engines.node</code>, <code>os</code>, <code>cpu</code>) and every <code>command</code> declared in <code>mcp_config.json</code> against your system <code>PATH</code>.</p>
<ul>
<li>If a Python MCP server requires <code>uvx</code> or <code>python3</code>, install <code>uv</code> (<code>brew install uv</code> / <code>curl -LsSf https://astral.sh/uv/install.sh | sh</code>) and restart Antigravity.</li>
<li>If <code>engines.node</code> reports a warning, upgrade Node.js to <code>&gt;= 20 LTS</code>.</li>
</ul>`,
        },
        {
          heading: '3. Duplicate Plugin Names & MCP Collisions',
          body: '<p>Antigravity silently drops a plugin if two directories under <code>~/.gemini/config/plugins/</code> declare the same <code>name</code> in <code>plugin.json</code>. Open the <b>Diagnostics</b> tab in AGY Market (or ask the agent to run <code>diagnose</code>) to detect duplicate names, MCP server collisions, and leftover <code>.agy-market-tmp-*</code> staging directories — and copy the one-click AI Repair Prompt if needed.</p>',
        },
        {
          heading: '4. Slow GitHub or npm Downloads (CN Network)',
          body: '<p>On first startup, AGY Market runs a fast first-past-the-post region probe comparing <code>registry.npmjs.org</code> against CN mirrors (<code>registry.npmmirror.com</code> / Tencent mirror). You can re-run <b>Auto-Detect Region</b> or configure a custom GitHub proxy / npm registry anytime under <b>Settings</b>.</p>',
        },
      ],
      zh: [
        {
          heading: '1. MCP 服务启动失败：calling "initialize": EOF',
          body: `<p>该错误表示 MCP 子进程在完成 stdio JSON-RPC 握手前就已退出，优先排查以下三点：</p>
<ul>
<li><b>尚未构建产物</b>：进入插件目录执行 <code>npm run build</code>，确保 <code>dist/mcp/server.js</code> 存在。</li>
<li><b>缺少依赖目录</b>：若 <code>node_modules/</code> 不存在，请执行 <code>npm install</code>。</li>
<li><b>软链接入口判断问题</b>：本地开发软链进 <code>~/.gemini/config/plugins/</code> 时，入口脚本需使用 <code>fs.realpathSync()</code> 比对路径（可在「诊断」页一键检测）。</li>
</ul>`,
        },
        {
          heading: '2. 缺少运行时二进制或 Node.js 版本不兼容',
          body: `<p>AGY Market 会自动检查插件的 <code>package.json</code>（<code>engines.node</code> / <code>os</code> / <code>cpu</code>）以及 <code>mcp_config.json</code> 中声明的每个启动命令（如 <code>node</code>、<code>uvx</code>、<code>python3</code>）是否存在于系统 <code>PATH</code>：</p>
<ul>
<li>若插件依赖 <code>uvx</code> / <code>python3</code>，可先安装 <code>uv</code>（如 <code>brew install uv</code>）后在 Customizations 中重启该插件 MCP 服务。</li>
<li>若提示 Node.js 版本偏低，建议升级到 Node.js 20 LTS 或 22 LTS。</li>
</ul>`,
        },
        {
          heading: '3. 插件重名静默丢弃与 MCP 服务名冲突',
          body: '<p>当 <code>~/.gemini/config/plugins/</code> 下有两个目录在 <code>plugin.json</code> 中声明了相同的 <code>name</code> 时，Antigravity 只会加载首个发现的插件，另一个会被静默忽略。打开 AGY Market 的「健康诊断」页即可一键检测重名、MCP 冲突及残留临时目录，并可一键复制结构化 AI 修复提示词。</p>',
        },
        {
          heading: '4. 国内网络访问 GitHub / npm 缓慢',
          body: '<p>AGY Market 首次启动会自动并发测速官方源与国内镜像（npmmirror / 腾讯云镜像），自动切换到更快的下载区域。你也可以随时在「设置」页点击「自动测速选区」，或自定义 npm 镜像与 GitHub 加速代理。</p>',
        },
      ],
    },
  },
  {
    slug: 'workflows',
    badge: { en: 'Operations', zh: '进阶工作流' },
    title: {
      en: 'Custom Catalogs, Presets, Snapshots & WebDAV Backup',
      zh: '自定义目录源、插件预设、本地快照回滚与 WebDAV 自动备份',
    },
    summary: {
      en: 'Publish team catalogs, sync GitHub plugins daily, save & switch plugin presets, roll back via local snapshots, and enable scheduled WebDAV cloud backups.',
      zh: '学习如何接入团队私有目录源、使用每日 GitHub 自动同步、管理插件组合预设、一键回滚本地历史快照以及配置安全的 WebDAV 定时备份。',
    },
    sections: {
      en: [
        {
          heading: '1. Custom Catalog Sources (HTTPS or Local JSON)',
          body: `<p>Add any HTTPS URL or absolute local file path under <b>Settings → Add Catalog Source</b>. A custom catalog uses the same <code>agy-market/catalog/v1</code> schema published at <code>plugins.json</code>:</p>
<pre><code>{
  "schema": "agy-market/catalog/v1",
  "generatedAt": "2026-01-01T00:00:00.000Z",
  "plugins": [
    {
      "id": "my-team-plugin",
      "name": "my-team-plugin",
      "owner": "my-org",
      "url": "https://github.com/my-org/my-team-plugin",
      "categories": ["dev"],
      "description": { "en": "Team helper", "zh": "团队效率插件" },
      "github": "my-org/my-team-plugin"
    }
  ]
}</code></pre>`,
        },
        {
          heading: '2. Plugin Presets (Switch Scenarios Quickly)',
          body: '<p>Presets let you save your currently installed plugins into a named bundle (e.g. <i>Database &amp; Server Ops</i> or <i>Frontend Sprint</i>), export/import presets as JSON, preview exactly which plugins are missing, and install them in one click with live per-item progress in the Operations Queue.</p>',
        },
        {
          heading: '3. Local History Snapshots & One-Click Rollback',
          body: '<p>Before restoring a backup or applying a preset, AGY Market automatically saves a timestamped local snapshot (retention cap configurable in Settings, default 20). You can also take manual snapshots anytime and roll back your workspace state (favorites, groups, notes, custom catalogs, presets) in one click — with an automatic pre-rollback safety snapshot.</p>',
        },
        {
          heading: '4. Remembered WebDAV Credentials & Scheduled Auto-Backup',
          body: '<p>When syncing backups over HTTPS WebDAV (Nextcloud, Jianguoyun, etc.), you may optionally check <b>Remember password</b>. Credentials are saved in a dedicated <code>0600</code> file bound to the exact URL + username and are <b>never included in exported backup JSON</b>. Once remembered, you can enable periodic automatic WebDAV backups (every 24h / 3d / 7d).</p>',
        },
      ],
      zh: [
        {
          heading: '1. 接入自定义目录源（HTTPS 或本地 JSON）',
          body: `<p>在 AGY Market 的「设置 → 添加目录源」中输入 HTTPS 地址或本地绝对路径即可接入团队内部目录。自定义目录遵循与本站 <code>plugins.json</code> 相同的 <code>agy-market/catalog/v1</code> 格式：</p>
<pre><code>{
  "schema": "agy-market/catalog/v1",
  "generatedAt": "2026-01-01T00:00:00.000Z",
  "plugins": [
    {
      "id": "my-team-plugin",
      "name": "my-team-plugin",
      "owner": "my-org",
      "url": "https://github.com/my-org/my-team-plugin",
      "categories": ["dev"],
      "description": { "en": "Team helper", "zh": "团队效率插件" },
      "github": "my-org/my-team-plugin"
    }
  ]
}</code></pre>`,
        },
        {
          heading: '2. 插件组合预设（Presets）',
          body: '<p>支持将当前已安装插件一键保存为命名预设（如「全栈开发」「运维排障」），也内置了常用精选预设。应用预设前会先对比差异，随后自动创建本地快照并通过顶部操作队列实时展示每个缺失插件的安装进度。</p>',
        },
        {
          heading: '3. 本地历史快照与一键回滚',
          body: '<p>在执行备份恢复、应用预设或重大变更前，AGY Market 会自动保存带时间戳的本地快照（默认保留最近 20 份，可自定义上限）。随时可从「备份与快照」页一键回滚收藏、分组、备注、目录源与预设（回滚前同样会自动留存一份防误操作快照）。</p>',
        },
        {
          heading: '4. WebDAV 凭据安全记忆与定时自动备份',
          body: '<p>使用 HTTPS WebDAV（坚果云、Nextcloud 等）云端同步时，可按需勾选「记住密码」。密码仅以 <code>0600</code> 权限保存在独立的本地凭据文件中，严格绑定 <code>URL + 用户名</code>，且<b>绝不会写入导出的备份 JSON</b>。记住凭据后可开启每 24 小时 / 3 天 / 7 天自动后台备份。</p>',
        },
      ],
    },
  },
];

export function renderGuidesIndexBody(loc, relHref) {
  const isZh = loc.code === 'zh';
  const pagePath = loc.guidesPath;
  const cards = GUIDES.map((g) => {
    const href = relHref(pagePath, `${loc.guidesPath}${g.slug}/`);
    return `<a class="plugin-card" href="${esc(href)}">
  <div class="card-head">
    <span class="cat-badge">${esc(g.badge[loc.code])}</span>
  </div>
  <div class="card-title" style="margin-top:6px;">${esc(g.title[loc.code])}</div>
  <p class="card-desc">${esc(g.summary[loc.code])}</p>
  <div class="card-meta"><span>${isZh ? '阅读指南 →' : 'Read guide →'}</span></div>
</a>`;
  }).join('\n');

  return `<section class="page-head">
  <div class="breadcrumb"><a href="${esc(relHref(pagePath, loc.urlPath))}">${esc(loc.strings.CRUMB_HOME)}</a> / <span>${esc(loc.strings.NAV_GUIDES)}</span></div>
  <h1>${isZh ? '专题使用与排错指南' : 'Guides & Reference'}</h1>
  <p class="lead">${
    isZh
      ? '深入理解 AGY Market 的静态安全能力扫描、运行环境兼容性排查、自定义目录源、预设组合与快照备份工作流。'
      : 'Deep-dive documentation covering static capability auditing, runtime troubleshooting, custom catalogs, presets, local snapshots, and WebDAV backups.'
  }</p>
</section>
<section class="section">
  <div class="plugin-grid">${cards}</div>
</section>`;
}

export function renderGuideDetailBody(guide, loc, relHref) {
  const isZh = loc.code === 'zh';
  const pagePath = `${loc.guidesPath}${guide.slug}/`;
  const sections = guide.sections[loc.code] || guide.sections.en;
  const others = GUIDES.filter((g) => g.slug !== guide.slug);

  return `<section class="page-head">
  <div class="breadcrumb">
    <a href="${esc(relHref(pagePath, loc.urlPath))}">${esc(loc.strings.CRUMB_HOME)}</a> /
    <a href="${esc(relHref(pagePath, loc.guidesPath))}">${esc(loc.strings.NAV_GUIDES)}</a> /
    <span>${esc(guide.badge[loc.code])}</span>
  </div>
  <div class="pill" style="margin-bottom:10px;display:inline-flex;">${esc(guide.badge[loc.code])}</div>
  <h1>${esc(guide.title[loc.code])}</h1>
  <p class="lead">${esc(guide.summary[loc.code])}</p>
</section>
<article class="prose">
${sections.map((sec) => `<section class="guide-section"><h2>${esc(sec.heading)}</h2>${sec.body}</section>`).join('\n')}
</article>
<section class="section">
  <h2>${isZh ? '其他专题指南' : 'More Guides'}</h2>
  <div class="plugin-grid">
    ${others
      .map(
        (g) => `<a class="plugin-card" href="${esc(relHref(pagePath, `${loc.guidesPath}${g.slug}/`))}">
      <div class="card-head"><span class="cat-badge">${esc(g.badge[loc.code])}</span></div>
      <div class="card-title" style="margin-top:6px;">${esc(g.title[loc.code])}</div>
      <p class="card-desc">${esc(g.summary[loc.code])}</p>
    </a>`,
      )
      .join('\n')}
  </div>
</section>`;
}
