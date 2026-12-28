# 爱快固件版本索引

[打开爱快固件库网页](https://zhuqq96789.github.io/ikuai-firmware-index/) · 按型号、分支、通道和格式查找固件。网页支持 `正式版 / Beta / Alpha` 通道筛选，通道标记取自官方文件名本身的 `beta` / `alpha` 段。

每行一个 `版本[_通道]_Build日期`，新版在前，按 Build 时间倒序。`_通道` 只在测试版出现：`4.0.319_beta_Build202612081427`、`4.0.319_alpha_Build202612081615`；正式版不带通道段（`4.0.318_Build202611301430`）。同一版本的不同 Build 分开记录。只认 `版本_Build日期` 的旧脚本会自动跳过带通道的行，不会把 Beta / Alpha 当成正式版。

| x86 | 3.x | 4.x |
| --- | --- | --- |
| 免费版 | [版本列表](version_list.txt) | [版本列表](version_4_list.txt) |
| 企业版 | [版本列表](version_enterprise_list.txt) | [版本列表](version_4_enterprise_list.txt) |

[官方设备](devices/) 按型号各建一个 TXT，同型号的 3.x 和 4.x 放在一起。各设备以本型号列表为准。

[自动更新](https://github.com/zhuqq96789/ikuai-firmware-index/actions/workflows/update-index.yml)在北京时间每天 **08:00、21:00** 查询爱快官方 3.x、4.x 接口，同步追加版本和更新日志，并为新型号创建 TXT。已有历史保留。

爱快小工具使用 [catalog.json](data/catalog.json) 获取完整索引。

[官方历史更新日志](official-history.md)只列版本和更新正文，每个 Build 一节，新增记录置顶。

索引中能取得并校验的原始固件都会备份到 [Releases](https://github.com/zhuqq96789/ikuai-firmware-index/releases)。网页优先给出官方链接，并提供项目归档作为备用。测试版（Beta / Alpha）不在 `patch.ikuai8.com` 的固定路径分发，网页因此只给归档下载或爱快官网入口，不会拼出失效直链。

官网日志：[免费版](https://www.ikuai8.com/index.php?option=com_content&view=article&id=331) · [企业版](https://www.ikuai8.com/index.php?option=com_content&view=article&id=447)

历史对照：[LucienShui](https://github.com/LucienShui/ikuai-firmware) · [LOVECHEN](https://github.com/LOVECHEN/ikuai-release) · [shiniuniu](https://github.com/shiniuniu/ikuai-firmware-public) · [iKuaiPatch](https://github.com/iKuaiPatch/firmware_archive) · [bikefly](https://github.com/bikefly/ikuaifw) · [C0KE](https://github.com/C0KE/ikuai-fireware) · [iKuaiPatch 清单归档](https://github.com/iKuaiPatch/tools/commits/main/submit3/Version_all)
