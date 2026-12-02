export const fileFields = ['歌词文件', '成品文件（WAV）', '封面文件'];
export const normalize = value => String(value ?? '').normalize('NFC').trim();
const headers = {
  title: /^歌曲外显中文名|^歌名$/, artist: /^歌手外显中文名|^歌手(IP)?$/i,
  lyrics: /^词作者|^作词人$/, music: /^曲作者|^作曲人$/, genre: /^歌曲风格$/,
  rights: /^版权性质/, copy: /歌曲\/文案线索/, platforms: /^上线平台$/, label: /^厂牌外显$/
};

export function makePlan(rows, files, method) {
  const [first, ...body] = rows;
  if (!first) throw Error('发行工作表为空');
  const columns = Object.fromEntries(Object.entries(headers).map(([key, pattern]) => {
    const matches = first.flatMap((name, index) => pattern.test(normalize(name)) ? [index] : []);
    if (matches.length > 1) throw Error('Excel 有重复表头：' + key);
    return [key, matches[0]];
  }));
  for (const key of ['title','artist','lyrics','music']) {
    if (columns[key] === undefined) throw Error('发行 Excel 缺少表头：' + key);
  }
  const paths = new Map();
  for (const file of files) {
    const path = file.webkitRelativePath.split('/').slice(1).map(normalize).join('/');
    if (paths.has(path)) throw Error('重名文件：' + path);
    paths.set(path, file);
  }
  const songs = [], identities = new Set();
  for (const [index, row] of body.entries()) {
    if (!row.some(value => normalize(value))) continue;
    const get = key => normalize(row[columns[key]]);
    const title = get('title'), artist = get('artist');
    if (![title, artist, get('lyrics'), get('music')].every(Boolean)) {
      throw Error('发行工作表第 ' + (index + 2) + ' 行缺少歌名、歌手或词曲署名');
    }
    const folder = artist + '/' + title + '/';
    if (identities.has(folder)) throw Error('发行表重复歌曲：' + artist + '／' + title);
    identities.add(folder);
    const attachments = [title + '.txt', title + '-' + artist + '.wav', title + '.jpg'].map(name => {
      const path = folder + name, file = paths.get(path);
      if (!file?.size) throw Error('缺少文件或文件为空：' + path);
      return file;
    });
    const note = [['版权性质','rights'],['歌曲/文案线索','copy'],['上线平台','platforms'],['厂牌外显','label']]
      .filter(([, key]) => get(key)).map(([label,key]) => label + '：' + get(key)).join('；');
    const fields = {'歌名': title, '歌手IP': artist, '作词人': get('lyrics'), '作曲人': get('music'),
      '制作方式': method, '歌曲风格': get('genre'), '备注': note};
    songs.push({title, artist, fields, attachments});
  }
  if (!songs.length) throw Error('发行工作表没有歌曲');
  return songs;
}

export function workbookFile(files) {
  const candidates = files.filter(f => f.webkitRelativePath.split('/').length === 2 &&
    /\.xlsx$/i.test(f.name) && !f.name.startsWith('~$'));
  if (candidates.length !== 1) throw Error('请选择顶层含一份发行 Excel 的交付目录');
  return candidates[0];
}

