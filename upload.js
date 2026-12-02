import {fileFields, normalize} from './plan.js';

const cleanHeader = s => s.normalize('NFKC').replace(/\s+/g, '').toLowerCase();
const display = val => Array.isArray(val) ? val.map(display).join('') : normalize(val?.text ?? val);
const hasValue = val => val != null && display(val) !== '';

export async function getFields(table) {
  const metas = await table.getFieldMetaList();
  const fields = {};
  for (const name of ['歌名','上传日期','作词人','作曲人','歌手IP','歌曲风格','制作方式','备注', ...fileFields]) {
    const matches = metas.filter(m => cleanHeader(m.name) === cleanHeader(name));
    if (matches.length !== 1) throw Error('飞书字段缺失或重名：' + name);
    fields[name] = matches[0];
    if (fileFields.includes(name) && fields[name].type !== 17) throw Error('需要附件类型：' + name);
  }
  return fields;
}

function encode(meta, val) {
  if (meta.type === 1) return [{type:'text', text:String(val)}];
  if (meta.type === 5 && meta.name === '上传日期') return val;
  if ([3,4].includes(meta.type)) {
    const option = meta.property?.options?.find(o => o.name === val);
    if (!option) throw Error(meta.name + ' 尚无选项「' + val + '」，请核对表内选项');
    const cell = {id:option.id, text:option.name};
    return meta.type === 3 ? cell : [cell];
  }
  throw Error('尚未适配字段类型：' + meta.name);
}

export function checkNewRowFilter(filter, method, methodValue) {
  if (filter === null) return;
  if (!Array.isArray(filter?.conditions)) throw Error('无法读取当前视图的筛选条件');
  const allowed = [display(methodValue), ...(Array.isArray(methodValue) ? methodValue : [methodValue]).map(v => v.id).filter(Boolean)];
  for (const clause of filter.conditions) {
    const values = Array.isArray(clause.value) ? clause.value : [clause.value];
    if (clause.fieldId !== method.id || clause.operator !== 'is' || values.length !== 1 || !allowed.includes(values[0]))
      throw Error('当前视图的筛选条件尚未适配，未新增记录');
  }
}

async function checkVisible(view, id) {
  let pageToken;
  do {
    const page = await view.getVisibleRecordIdListByPage({pageSize:200, pageToken});
    if (page.recordIds.includes(id)) return;
    if (!page.hasMore) break;
    if (page.pageToken == null || page.pageToken === pageToken) throw Error('视图分页未完成');
    pageToken = page.pageToken;
  } while (true);
  throw Error('该行未在目标视图中显示，请核对记录 ' + id);
}

export async function inspectInterrupted(ctx, song, saved) {
  const {guard, table, view, fields} = ctx;
  const fieldName = saved.pending;
  if (!saved.recordId || !fileFields.includes(fieldName)) throw Error('尚无可核对的附件写入记录');
  if (saved.files?.[fieldName]) throw Error('此栏已有已核实回执，请核对原附件');
  await guard();
  await checkVisible(view, saved.recordId);
  const field = await table.getField(fields[fieldName].id);
  for (let pass = 0; pass < 2; pass++) {
    if (pass) await new Promise(resolve => setTimeout(resolve, 2500));
    const row = (await table.getRecordById(saved.recordId)).fields;
    if (display(row[fields['歌名'].id]) !== song.title || display(row[fields['歌手IP'].id]) !== song.artist)
      throw Error('原行身份发生变化');
    if ((await field.getValue(saved.recordId))?.length) return '附件已在原行，继续时按文件内容核实';
  }
  await guard();
  return '已两次回读确认为空';
}

async function digest(buffer) {
  const bytes = new Uint8Array(await crypto.subtle.digest('SHA-256', buffer));
  return Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('');
}

function remainingFields(current, wanted, fields) {
  const missing = {};
  for (const [name, value] of Object.entries(wanted)) {
    const id = fields[name].id;
    if (!hasValue(current[id])) missing[id] = value;
    else if (name !== '上传日期' && display(current[id]) !== display(value)) throw Error('原行字段有差异：' + name);
  }
  return missing;
}

export async function uploadSong(ctx, song, saved, save) {
  const {table, view, fields, guard} = ctx;
  await guard();
  const date = new Date(Date.now() + 8 * 3600000).toISOString().slice(0,10);
  const wanted = {};
  for (const [name,val] of Object.entries({...song.fields, '上传日期': fields['上传日期'].type === 5 ? Date.parse(date + 'T00:00:00+08:00') : date}))
    if (val !== '') wanted[name] = encode(fields[name], val);
  const conditions = [{fieldId:fields['歌名'].id,operator:'is',value:song.title}];
  if (ctx.scopeConditions) conditions.push(...ctx.scopeConditions);
  const byTitle = await table.getRecordsByPage({pageSize:200, filter:{conjunction:'and', conditions}});
  if (byTitle.hasMore || byTitle.records.length > 1) throw Error('同名记录不唯一：' + song.title);
  const row = byTitle.records[0];
  if (row && (display(row.fields[fields['歌名'].id]) !== song.title || display(row.fields[fields['歌手IP'].id]) !== song.artist))
    throw Error('同名记录的歌名或歌手不匹配，请核对');
  if (saved.recordId && row?.recordId !== saved.recordId) throw Error('原记录 ID 与当前查重结果不一致');
  let id = row?.recordId;
  if (!id) {
    if (saved.pending) throw Error('上一次写入结果待确认，请先在飞书核对');
    checkNewRowFilter(await view.getFilterInfo(), fields['制作方式'], wanted['制作方式']);
    const values = remainingFields({}, wanted, fields);
    await guard();
    saved.pending = '新增记录'; save(saved);
    id = await table.addRecord({fields:values});
    if (!id) throw Error('未取得新增记录 ID');
  }
  saved.recordId = id;
  if (saved.pending === '新增记录') delete saved.pending;
  save(saved);
  await checkVisible(view, id);
  const missing = remainingFields((await table.getRecordById(id)).fields, wanted, fields);
  if (Object.keys(missing).length) {
    await guard();
    await table.setRecord(id, {fields:missing});
  }
  if (Object.keys(remainingFields((await table.getRecordById(id)).fields, wanted, fields)).length)
    throw Error('资料字段未保存完整');
  saved.files ??= {};
  for (const [i,name] of fileFields.entries()) {
    await guard();
    const field = await table.getField(fields[name].id);
    const file = song.attachments[i];
    const sha256 = await digest(await file.arrayBuffer());
    let items = (await field.getValue(id)) ?? [];
    const previous = saved.files[name];
    if (!items.length) {
      if (saved.pending === name || previous) throw Error(name + ' 上一次的结果待核对');
      await guard();
      saved.pending = name; save(saved);
      await field.setValue(id, file);
      items = (await field.getValue(id)) ?? [];
      if (items.length !== 1 || !items[0].token || items[0].name !== file.name || items[0].size !== file.size)
        throw Error(name + ' 写入后未取得匹配的附件');
    } else {
      if (items.length !== 1 || items[0].size !== file.size || !items[0].token) throw Error(name + ' 已有不同附件');
      if (previous?.token !== items[0].token || previous?.sha256 !== sha256) {
        const [url] = await field.getAttachmentUrls(id);
        const response = await fetch(url);
        if (!response.ok || await digest(await response.arrayBuffer()) !== sha256) throw Error(name + ' 原附件内容不匹配');
      }
    }
    saved.files[name] = {name:file.name, sha256, token:items[0].token};
    if (saved.pending === name) delete saved.pending;
    save(saved);
  }
  await guard();
  await checkVisible(view, id);
  const final = (await table.getRecordById(id)).fields;
  if (Object.keys(remainingFields(final, wanted, fields)).length || fileFields.some(name => {
    const items = final[fields[name].id];
    return !Array.isArray(items) || items.length !== 1 || items[0].token !== saved.files[name].token;
  })) throw Error('整行最终回读未通过');
  saved.verifiedAt = new Date().toISOString(); save(saved);
}
