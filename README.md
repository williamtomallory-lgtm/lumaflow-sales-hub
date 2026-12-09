# LumaFlow 商品数据

本仓库维护天昭灯网的产品数据、检索索引、图片和历史 Release。程序的开发入口为 [LumaFlow 代码仓库](https://github.com/williamtomallory-lgtm/lumaflow-desktop)。

| 内容 | 位置 |
| --- | --- |
| 双机采集档案、分卷与逐配置核齐包 | [2026-12-08 采集 Release](https://github.com/williamtomallory-lgtm/lumaflow-sales-hub/releases/tag/tianzhao-2hong-20261208) |
| 网页使用的产品索引、OCR 索引与初始业务数据 | [src/data](src/data) |
| 网页使用的商品预览图 | [public/tianzhao-sprites](public/tianzhao-sprites) |
| 2026-09-20 知识库原始记录、图像清单与 SQLite 索引 | [knowledge_base/tianzhao-products](knowledge_base/tianzhao-products) |

不同快照有各自的覆盖范围。十二月采集分卷含 1,187 个已发现编码，逐配置核齐包收录其中 12 款、40 个配置。网页的九月目录按独立快照发布。

更新数据时保留商品编码、配置归属和来源记录。需要让网页采用新的数据版本时，在代码库更新固定的数据提交并运行网页测试。
