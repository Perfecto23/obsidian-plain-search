# 原文搜索 · Plain Search

在 Obsidian 里输入 `蓝色 天空`，只找中间有一个空格的这段原文。符号、连续空格也照原样搜索。桌面和手机使用同一个插件。

[在 Obsidian 中安装](https://community.obsidian.md/plugins/plain-search) · [下载 ZIP](https://github.com/Perfecto23/obsidian-plain-search/releases/latest/download/plain-search.zip) · [版本与校验值](https://github.com/Perfecto23/obsidian-plain-search/releases/latest) · [English](README.md)

<p>
  <img width="48%" src="docs/desktop.png" alt="桌面端按文件分组显示结果">
  <img width="48%" src="docs/mobile.png" alt="手机端高亮显示中文原文与行号">
</p>

以上为插件在浏览器测试环境中用示例笔记渲染的桌面和手机布局。

## 怎么用

从工具栏或命令面板打开 **Plain Search → 打开原文搜索**。左侧按笔记分组，初次搜索时最近修改的排在前面。每组有路径、匹配次数和带行号的原文。点文件名折叠，点原文跳转。编辑模式会选中文字，阅读模式会跳到对应行。

直接粘贴一段文字，或按 **Shift+Enter** 换行。搜索会保留换行、缩进和空行。点命中旁的展开按钮可以看前后各两行，点正文可跳到原文。超长预览会截短，跳转时仍选中完整范围。

搜索能读到正在编辑的 Markdown。修改笔记后只更新相关结果，其他笔记的折叠、上下文和翻页状态会保留。新增命中的笔记排在末尾，点刷新可重新按修改时间排列。

- **Aa** 区分大小写。
- **ab** 开启全词匹配。搜 `API` 可以找到「读API文档」，跳过 `APIs` 和 `API_v2`。汉字间视为边界，不做中文分词。
- **.\*** 开启正则。`^## .+` 找二级标题，`蓝色\s+天空` 可以在两词之间匹配空格或换行。空匹配会跳过，耗时过长会中止。
- **筛选** 可以包含或排除路径。填 `笔记/` 找路径里有这段文字的文件。多个条件用逗号隔开，排除优先。带 `*` 的条件匹配完整路径，星号可跨目录，例如 `笔记/*计划*.md`。
- **桌面** 支持上下键、回车、Esc 和按住 Cmd 或 Ctrl 点击在新标签页打开。安装包默认不占用快捷键，可在设置里搜索 Plain Search 绑定。
- **手机** 在工具栏菜单或命令面板打开，点击结果后侧栏收起，再打开可继续看同一批结果。

## 安装和卸载

需要 Obsidian 1.8.7 或更高版本。在[社区插件页面](https://community.obsidian.md/plugins/plain-search)点 **Add to Obsidian**，安装后启用。

手动安装时，解压 `plain-search.zip`，把内含 `main.js`、`manifest.json` 和 `styles.css` 的整个 `plain-search` 文件夹放进库的 `.obsidian/plugins/`，重启 Obsidian，在第三方插件中启用。若手机单独使用配置目录，在该目录的 `plugins/plain-search/` 下放同一套文件并启用。停用后移除插件目录即可卸载。

## 会搜到什么

只读 Markdown 源文，包含属性、代码块和链接。文件名、附件和 PDF 不参与匹配。每处命中分别计数。先显示 40 篇，每篇先显示 3 处，可继续展开。读取失败会显示数量，点提示可只重试失败的笔记。

插件不上传笔记，不写索引或搜索历史。通过 Obsidian 读取内容，云盘可能需要先下载文件。可用时遵循 Obsidian 的排除设置，`.ignore` 和 `.gitignore` 不生效。路径筛选不能替代权限控制。清空搜索框或关闭面板会释放缓存。

[构建与测试](CONTRIBUTING.md) · [MIT 许可证](LICENSE)
