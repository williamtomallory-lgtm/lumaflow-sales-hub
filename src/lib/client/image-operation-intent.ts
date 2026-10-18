import type { FileUIPart } from "ai";

export type ImageOperation = "generate" | "edit" | "analyze";

export type ImageOperationIntent = {
  operation: ImageOperation;
  /** True when the prompt itself explicitly asks for an image operation. */
  explicit: boolean;
};

export type ImageOperationIntentInput = {
  prompt: string;
  images?: readonly FileUIPart[];
  /** Image workspace context, used for unambiguous visual descriptions. */
  enabled?: boolean;
};

// Keep routing deterministic. This is a small UI convenience classifier; it
// does not inspect image pixels or send private attachments to a remote model.
const generatePattern = /(?:生图|图片生成|生成(?:一张|一个)?(?:[^\s，。,.]{0,20})?(?:图片|图像|海报|封面|效果图|插画|照片|头像)|画(?:一张|个)?(?:[^\s，。,.]{0,12})?(?:图片|图像|海报|封面|效果图|插画)|绘制(?:[^\s，。,.]{0,12})?(?:图片|图像|海报|封面|效果图)|创作(?:[^\s，。,.]{0,12})?(?:图片|图像|海报|封面|效果图)|制作(?:一张|个)?(?:图片|图像|海报|封面|效果图)|设计(?:一张|个)?(?:图片|图像|海报|封面|效果图)|做(?:一张|个)?(?:[^\s，。,.]{0,8})?(?:图片|图像|海报|封面|效果图)|出图|generate\s+(?:an?\s+)?(?:image|picture|poster|illustration)|create\s+(?:an?\s+)?(?:image|picture|poster|illustration)|draw\s+(?:an?\s+)?(?:image|picture|poster|illustration)|render\s+(?:an?\s+)?(?:image|picture|poster|illustration))/iu;
const editPattern = /(?:编辑|修改|修图|改图|重绘|重制|变换|替换|移除|删除|添加|加上|换成|改成|调整|美化|抠图|扩图|放大|缩小|edit|retouch|inpaint|remove|replace|add|change|transform|upscale)/iu;
const analyzePattern = /(?:分析|识别|描述|查看|看看|解读|提取文字|ocr|analy[sz]e|describe|inspect|read\s+(?:the\s+)?image)/iu;
const imageNounPattern = /(?:图片|图像|照片|海报|封面|效果图|插画|头像|image|picture|poster|illustration|photo)/iu;
const visualRequestPattern = /(?:生成|绘制|画出|创作|制作|设计|改绘|变成|制作成|设计成|创作为|绘制成|改绘为).{0,40}(?:图[片像]?|照片|海报|封面|插画|头像|贴纸|漫画|分镜|壁纸|公仔)|(?:^|[，。,:：\s])(?:请|帮我|给我)?画(?:一[只条匹头幅张个]|个|只)|\b(?:draw|paint|render)\s+\S|\b(?:generate|create|make)\b.{0,45}\b(?:image|picture|photo|poster|illustration|portrait|wallpaper|sticker)\b/iu;
const visualDescriptionPattern = /^(?:a\s+|an\s+|the\s+)?(?:photo|picture|image|portrait|illustration|painting|photograph)\s+(?:of|showing)\b/iu;
const imageHelpPattern = /^(?:请问)?(?:你|这个模型|这个图片模型|图片模型|模型)?(?:能不能|能|可以|会|支持)(?:生图|画画|生成图片|生成图像)[吗么?？]*$|^(?:can|could|do|does)\s+(?:you|this\s+model)\s+(?:generate|create|draw|make)\s+(?:images?|pictures?)\s*[?？]?$|(?:生图|生成图片|图片生成).{0,16}(?:报错|出错|失败|超时|很慢|太慢)|(?:为什么|为何).{0,16}(?:生成图片|生图)/iu;
// Discussing images or writing a prompt is a text task, even in Image.
const textOnlyPattern = /(?:不要|别|无需|不用|不需要).{0,6}(?:生图|出图|画图|画画|生成|绘制|制作图片)|(?:解释|介绍|什么是|是什么意思|如何|怎么|教程|原理).{0,24}(?:生图|出图|图片生成|生成图片)|(?:生图|图片生成|生成图片).{0,16}(?:是什么|是什么意思|原理|教程)|(?:写|编写|优化|润色|解释|修改|生成).{0,20}(?:提示词|prompt)|(?:海报|封面|图片).{0,6}(?:文案|说明文字|描述文字)|\b(?:do\s+not|don't|without)\s+(?:generate|create|draw|render)\b|\b(?:explain|how\s+to|what\s+is)\b.{0,30}\b(?:image|picture|generat)|\b(?:write|improve|explain|rewrite)\b.{0,30}\bprompt\b/iu;

/**
 * Resolve the local image endpoint operation from explicit user wording,
 * attachments, and the optional 生图 toggle.
 *
 * The rules intentionally keep the user's words in charge:
 * - an explicit generate/edit request with an image is an edit;
 * - an explicit generate/edit request without an image is a generate;
 * - an image by itself is an analyze request;
 * - Image mode never forces ordinary text questions into generation;
 * - a plain attached image defaults to analysis until an edit is requested.
 */
export function resolveImageOperationIntent({ prompt, images = [], enabled = false }: ImageOperationIntentInput): ImageOperationIntent | null {
  const text = prompt.trim();
  const hasImages = images.length > 0;
  const textOnly = textOnlyPattern.test(text) || imageHelpPattern.test(text);
  const explicitGenerate = !textOnly && (generatePattern.test(text) || visualRequestPattern.test(text));
  const explicitEdit = editPattern.test(text) && (hasImages || imageNounPattern.test(text));
  const explicitAnalyze = analyzePattern.test(text);

  if (hasImages) {
    if (!textOnly && (explicitGenerate || explicitEdit)) return { operation: "edit", explicit: true };
    return { operation: "analyze", explicit: explicitAnalyze };
  }
  if (textOnly) return null;
  if (explicitGenerate || explicitEdit) return { operation: "generate", explicit: true };
  if (enabled && visualDescriptionPattern.test(text)) return { operation: "generate", explicit: false };
  return null;
}

export function isImageOperationPrompt(prompt: string): boolean {
  return resolveImageOperationIntent({ prompt }) !== null;
}
