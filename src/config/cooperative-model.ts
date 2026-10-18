export const COOPERATIVE_PROFILE_ID = "local:muse-cooperative";
export const COOPERATIVE_MODES = [
  { id: "auto", label: "Auto", subtitle: "自动选择", detail: "按任务选择参与模型；实际参与情况会显示在回答中。" },
  { id: "light", label: "Light", subtitle: "快速主答", detail: "由云端 Muse 直接回答，不加载本地候选模型。" },
  { id: "medium", label: "Medium", subtitle: "双模型协作", detail: "Bonsai 27B 提供候选，云端 Muse 复核；未参与的模型会如实标注。" },
  { id: "ultra", label: "Ultra", subtitle: "三模型协作", detail: "Bonsai 27B 与本地 Muse 30B 分别提供候选，云端 Muse 复核；两个本地模型依次加载。缺少任一候选时不报告三模型协作成功。" },
] as const;
