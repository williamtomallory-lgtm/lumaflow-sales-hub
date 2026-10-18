// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
vi.mock("../server/data-repository", () => ({ getDataSnapshot: vi.fn(async () => ({ source: 'json', products: [], knowledgeEntries: [] })) }));
vi.mock("../knowledge/store", () => ({ getKnowledgeTextById: vi.fn(async () => '合同付款条件：验收完成后30天付款。') }));
vi.mock("./knowledge-retrieval", () => ({ searchConfirmedKnowledge: vi.fn(async () => [{ id: 'confirmed', citation: '人工确认合同原文' }]) }));
vi.mock("./tianzhao-knowledge", () => ({ getTianzhaoProduct: vi.fn(), searchTianzhaoProducts: vi.fn(() => ({ total: 0, products: [] })) }));
vi.mock("../server/web-search", () => ({ searchWeb: vi.fn(async () => [{ title: '航班官方页面', url: 'https://example.com/flight', content: '暂无票价' }]) }));
import { collectAnswerEvidence } from './answer-evidence';
import { getKnowledgeTextById } from '../knowledge/store';
import { getDataSnapshot } from '../server/data-repository';
import { searchConfirmedKnowledge } from './knowledge-retrieval';
import { searchWeb } from '../server/web-search';
beforeEach(() => vi.clearAllMocks());
afterEach(() => vi.restoreAllMocks());
describe('mandatory evidence retrieval', () => {
  it('reads matched source text, instead of answering from just the search summary', async () => {
    const result=await collectAnswerEvidence({ text:'合同的付款条件',source:'local',documentIds:[] });
    expect(getKnowledgeTextById).toHaveBeenCalledWith('confirmed');
    expect(result?.instructions).toContain('验收完成后30天付款');
    expect(searchWeb).not.toHaveBeenCalled();
  });
  it('keeps selected documents within their exact authorized scope', async () => {
    await collectAnswerEvidence({ text:'汇总付款条件',source:'local',documentIds:['authorized'] });
    expect(getKnowledgeTextById).toHaveBeenCalledExactlyOnceWith('authorized');
    expect(getDataSnapshot).not.toHaveBeenCalled();expect(searchConfirmedKnowledge).not.toHaveBeenCalled();
  });
  it('never turns missing live inventory into a promised shipment', async () => {
    const result=await collectAnswerEvidence({ text:'18W黑色轨道灯今天能发吗，库存多少',source:'local',documentIds:[] });
    expect(result?.fallback).toContain('不能确认今天能发货');
    expect(result?.calls[0].output).toMatchObject({ queries:['18W黑色轨道灯今天能发吗，库存多少','轨道灯'],formalSource:'json' });
  });
  it('uses internet without reading private files for an unrelated flight query', async () => {
    const result=await collectAnswerEvidence({ text:'今天去北京的机票',source:'web',documentIds:[] });
    expect(searchWeb).toHaveBeenCalledExactlyOnceWith('今天去北京的机票', undefined);
    expect(getKnowledgeTextById).not.toHaveBeenCalled();expect(getDataSnapshot).not.toHaveBeenCalled();
    expect(result?.calls[0].toolName).toBe('webSearch');
  });
  it('keeps mixed private evidence out of automatic internet requests', async () => {
    await collectAnswerEvidence({ text:'合同付款金额和今天汇率',source:'mixed',documentIds:['authorized'] });
    expect(searchWeb).not.toHaveBeenCalled();expect(getKnowledgeTextById).toHaveBeenCalledWith('authorized');
  });
  it('returns actual source links and bounded excerpts when summary is unavailable', async () => {
    vi.mocked(searchWeb).mockResolvedValueOnce([{ title: '肇庆市政府非遗公告', url: 'https://www.zhaoqing.gov.cn/example', content: '这是实际公告的节选。'.repeat(800) }]);
    const result = await collectAnswerEvidence({ text:'肇庆市第一批非物质文化遗产',source:'web',documentIds:[],readOnlyWeb:true,contextBudget:3500 });
    expect(result?.fallback).toContain('[肇庆市政府非遗公告](https://www.zhaoqing.gov.cn/example)');
    expect(result?.fallback).toContain('这是实际公告的节选');
    expect(result?.fallback).toContain('完整名单');
    expect(result?.instructions.length).toBeLessThan(4200);
    expect(result?.readOnlyWeb).toBe(true);
    expect(searchWeb).toHaveBeenCalledTimes(1);
  });
  it('preserves cancellation without inventing a failed or successful search', async () => {
    const controller=new AbortController(); controller.abort();
    await expect(collectAnswerEvidence({text:'肇庆非遗',source:'web',documentIds:[],signal:controller.signal})).rejects.toThrow();
    expect(searchWeb).not.toHaveBeenCalled();
  });
  it('does not send an explicitly selected private document request online even if its source was mislabelled', async () => {
    await collectAnswerEvidence({text:'非遗内部材料',source:'web',documentIds:['private']});
    expect(searchWeb).not.toHaveBeenCalled();
  });
  it('reports no matching excerpts and failed requests honestly', async () => {
    vi.mocked(searchWeb).mockResolvedValueOnce([]);
    expect((await collectAnswerEvidence({text:'肇庆非遗',source:'web',documentIds:[]}))?.fallback).toContain('没有返回可核对的网页来源');
    vi.mocked(searchWeb).mockRejectedValueOnce(new Error('offline'));
    expect((await collectAnswerEvidence({text:'肇庆非遗',source:'web',documentIds:[]}))?.fallback).toContain('互联网查询失败');
  });
});
