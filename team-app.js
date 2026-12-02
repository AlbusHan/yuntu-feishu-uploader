import readXlsxFile, {readSheetNames} from 'read-excel-file';
import {makePlan, workbookFile} from './plan.js';
import {uploadSong, inspectInterrupted} from './upload.js';
import {connectTeam} from './team-scope.js';

const el = id => document.getElementById(id);
const folder = el('folder'), sheet = el('sheet'), send = el('send'), bind = el('bind'), status = el('status');
let ctx, book, files, songs = [], batch;
const keyFor = song => JSON.stringify(['team-upload',ctx.tableId,ctx.scopedViewId,batch,song.artist,song.title]);
const canUpload = () => songs.length > 0 && (el('review').hidden || el('resume').checked);
el('resume').onchange = () => { send.disabled = !canUpload(); };
el('receipts').onclick = () => {
  const records = songs.map(song => ({title:song.title,artist:song.artist,...JSON.parse(localStorage.getItem(keyFor(song)) || '{}')}));
  const url = URL.createObjectURL(new Blob([JSON.stringify({batch,view:ctx.viewName,tableId:ctx.tableId,viewId:ctx.scopedViewId,records},null,2)],{type:'application/json'}));
  const link = document.createElement('a');
  link.href = url;
  link.download = batch + '-' + ctx.viewName + '-上传回执.json';
  link.click();
  setTimeout(() => URL.revokeObjectURL(url),1000);
};
function clearPreview() {
  songs = [];
  send.disabled = true;
  el('preview').textContent = '';
  el('songs').replaceChildren();
  el('progress').hidden = true;
  el('review').hidden = el('receipts').hidden = true;
  el('resume').checked = false;
}
async function preview() {
  clearPreview();
  if (!sheet.value) return;
  folder.disabled = sheet.disabled = bind.disabled = true;
  try {
    await ctx.guard();
    if ((ctx.viewName === '原创' || ['原创','洗歌','二创'].includes(sheet.value)) && sheet.value !== ctx.viewName)
      throw Error('所选工作表与当前飞书视图不同。');
    songs = makePlan(await readXlsxFile(book, {sheet:sheet.value}), files, ctx.method);
    el('preview').textContent = songs.length + ' 首，' + songs.length * 3 + ' 份附件。目标为「' + ctx.viewName + '」。';
    for (const song of songs.slice(0,5)) {
      const item = document.createElement('li');
      item.textContent = song.title + ' · ' + song.artist;
      el('songs').append(item);
    }
    el('review').hidden = !/待审|预审/.test(batch);
    send.disabled = !canUpload();
    el('receipts').hidden = !songs.some(song => localStorage.getItem(keyFor(song)));
    status.textContent = '请核对歌曲及目标视图，然后开始上传。';
  } catch (error) { status.textContent = error.message; }
  finally { folder.disabled = sheet.disabled = bind.disabled = false; }
}

bind.disabled = window.parent === window;
bind.onclick = async () => {
  clearPreview();
  ctx = undefined;
  folder.value = '';
  folder.disabled = sheet.disabled = bind.disabled = true;
  sheet.replaceChildren(new Option('先选择目录',''));
  el('target').textContent = '正在读取飞书视图和筛选条件…';
  try {
    const {bitable} = await import('@lark-base-open/js-sdk');
    ctx = await connectTeam(bitable.base);
    el('target').textContent = '云途团队 / ' + ctx.viewName + ' · 制作方式「' + ctx.method + '」';
    folder.disabled = false;
    status.textContent = '请选择含一份发行 Excel 和各歌手文件夹的目录。';
  } catch (error) { el('target').textContent = '未连接到目标视图'; status.textContent = error.message; }
  finally { bind.disabled = false; }
};

folder.onchange = async () => {
  clearPreview();
  folder.disabled = sheet.disabled = bind.disabled = true;
  sheet.replaceChildren(new Option('选择工作表',''));
  try {
    files = Array.from(folder.files);
    book = workbookFile(files);
    batch = book.webkitRelativePath.split('/')[0];
    const names = await readSheetNames(book);
    for (const name of names) sheet.add(new Option(name,name));
    sheet.disabled = false;
    if (names.includes(ctx.viewName)) {
      sheet.value = ctx.viewName;
      await preview();
    } else status.textContent = '请选择本次交付对应的发行工作表。';
  } catch (error) { status.textContent = error.message; }
  finally { bind.disabled = folder.disabled = false; }
};
sheet.onchange = preview;
send.onclick = async () => {
  if (!canUpload()) return;
  el('resume').disabled = true;
  send.disabled = bind.disabled = folder.disabled = sheet.disabled = true;
  const progress = el('progress');
  progress.max = songs.length;
  progress.value = 0;
  progress.hidden = false;
  try {
    if (!navigator.locks) throw Error('请从支持 Web Locks 的桌面浏览器打开飞书。');
    await navigator.locks.request('team-upload-' + ctx.tableId, {ifAvailable:true}, async lock => {
      if (!lock) throw Error('此浏览器的另一个页面正在上传。');
      for (const song of songs) {
        await ctx.guard();
        status.textContent = '已核实 ' + progress.value + '/' + songs.length + '，正在上传《' + song.title + '》。';
        const key = keyFor(song);
        el('receipts').hidden = false;
        const saved = JSON.parse(localStorage.getItem(key) || '{}');
        const save = value => localStorage.setItem(key,JSON.stringify(value));
        if (saved.recordId && saved.pending && saved.pending !== '新增记录' &&
            await inspectInterrupted(ctx,song,saved) === '已两次回读确认为空') {
          delete saved.pending;
          save(saved);
        }
        await uploadSong(ctx,song,saved,save);
        progress.value++;
      }
    });
    status.textContent = '已逐首核实 ' + songs.length + ' 首，每首三份附件。';
  } catch (error) { status.textContent = '已暂停，已核实 ' + progress.value + ' 首。' + error.message; }
  finally {
    el('resume').disabled = false;
    send.disabled = progress.value === songs.length;
    bind.disabled = sheet.disabled = folder.disabled = false;
  }
};
if (!bind.disabled) bind.click();
