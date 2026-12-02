import {getFields} from './upload.js';

const tableHash = 'bc6553f5239ceda43bcfe9f4760fb0342c7140e20ebc31092efe0c9606ea8d5c';
const originalViewHash = '5e9f6212baa7d89bbc75ef269509414867b28d31a7514a395ea8aa03262bffe2';
const views = ['原创', '洗歌', '二创'];

async function hashId(id) {
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(id || ''));
  return Array.from(new Uint8Array(hash), byte => byte.toString(16).padStart(2, '0')).join('');
}

export function scopeForView(filter, field, viewName) {
  if (viewName === '原创' && (filter === null || filter?.conditions?.length === 0)) {
    const option = field.property?.options?.find(item => item.name === '原创');
    if (field.type !== 1 && !option) throw Error('制作方式缺少「原创」选项。');
    return [{fieldId:field.id, operator:'is', value:option ? [option.id] : '原创'}];
  }
  methodForView(filter, field, viewName);
  return filter.conditions;
}

export function methodForView(filter, field, viewName) {
  if (filter?.conditions?.length !== 1) throw Error('请核对视图筛选，需按一个制作方式精确筛选。');
  const [rule] = filter.conditions;
  const values = Array.isArray(rule.value) ? rule.value : [rule.value];
  if (rule.fieldId !== field.id || rule.operator !== 'is' || values.length !== 1)
    throw Error('该视图的制作方式筛选尚未适配。');
  const value = values[0];
  const options = field.property?.options ?? [];
  const method = options.find(option => option.id === value || option.name === value)?.name ??
    (field.type === 1 && typeof value === 'string' ? value : '');
  if (!views.includes(viewName) || !method || (viewName === '原创' && method !== '原创') ||
      views.some(name => name !== viewName && name === method))
    throw Error('视图和制作方式不一致，请检查筛选。');
  return method;
}

export async function connectTeam(base) {
  const {tableId, viewId} = await base.getSelection();
  if (await hashId(tableId) !== tableHash) throw Error('请打开指定发行表的「云途团队」。');
  const table = await base.getTableById(tableId);
  if (await table.getName() !== '云途团队') throw Error('当前数据表名称发生变化。');
  const metas = await table.getViewMetaList();
  const selected = metas.find(meta => meta.id === viewId);
  if (!views.includes(selected?.name) || metas.filter(meta => meta.name === selected.name).length !== 1)
    throw Error('请在「原创」「洗歌」或「二创」视图打开插件。');
  if (selected.name === '原创' && await hashId(viewId) !== originalViewHash)
    throw Error('请使用已绑定的「原创」视图。');
  const view = await table.getViewById(viewId);
  const fields = await getFields(table);
  const readScope = async () => scopeForView(await view.getFilterInfo(), fields['制作方式'], selected.name);
  const scopeConditions = await readScope();
  const method = methodForView({conditions:scopeConditions}, fields['制作方式'], selected.name);
  const guard = async () => {
    const current = await base.getSelection();
    if (current.tableId !== tableId || current.viewId !== viewId || await view.getName() !== selected.name ||
        JSON.stringify(await readScope()) !== JSON.stringify(scopeConditions)) throw Error('视图或筛选已切换，请重新预览。');
  };
  await guard();
  return {table, view, fields, guard, method, scopeConditions, scopedViewId:viewId, tableId, viewName:selected.name};
}
