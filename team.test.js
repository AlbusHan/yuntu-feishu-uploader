import test from 'node:test';
import assert from 'node:assert/strict';
import {methodForView,scopeForView} from './team-scope.js';
import {makePlan} from './plan.js';
import {uploadSong} from './upload.js';

const field = {id:'method',type:3,property:{options:[{id:'a',name:'翻唱'},{id:'b',name:'二创'},{id:'c',name:'原创'}]}};
const filter = value => ({conditions:[{fieldId:'method',operator:'is',value:[value]}]});
test('按视图筛选还原制作方式选项', () => {
  assert.equal(methodForView(filter('a'),field,'洗歌'),'翻唱');
  assert.equal(methodForView(filter('b'),field,'二创'),'二创');
  assert.equal(methodForView(filter('c'),field,'原创'),'原创');
});
test('原创固定视图无筛选时仍按制作方式查重', () => {
  assert.deepEqual(scopeForView(null,field,'原创'),filter('c').conditions);
  assert.deepEqual(scopeForView({conditions:[]},{id:'method',type:1},'原创'),[{fieldId:'method',operator:'is',value:'原创'}]);
  assert.throws(() => scopeForView(filter('a'),field,'原创'));
});
test('拒绝视图错配和无法判定的筛选', () => {
  for (const value of ['b','c','不存在']) assert.throws(() => methodForView(filter(value),field,'洗歌'));
  for (const invalid of [null,{conditions:[]},{conditions:[...filter('a').conditions,...filter('b').conditions]}])
    assert.throws(() => methodForView(invalid,field,'洗歌'));
});
test('发行表和三个附件生成对应制作方式', () => {
  const files = ['样歌.txt','样歌-测试艺人.wav','样歌.jpg'].map(name => ({name,size:5,webkitRelativePath:'测试批/测试艺人/样歌/'+name}));
  const rows = [['歌名','歌手IP','作词人','作曲人'],['样歌','测试艺人','甲','乙']];
  for (const method of ['原创','翻唱','二创']) {
    const [song]=makePlan(rows,files,method);
    assert.equal(song.fields['制作方式'],method);
    assert.deepEqual(song.attachments.map(file=>file.name),files.map(file=>file.name));
  }
});

for (const method of ['原创','洗歌','二创']) {
test(method + '与另两个视图同名同歌手时逐件写入目标行，切换后暂停', async () => {
  const assets = ['样歌.txt','样歌-测试艺人.wav','样歌.jpg'].map(name => {
    const file = new File([name],name);
    Object.defineProperty(file,'webkitRelativePath',{value:'测试批/测试艺人/样歌/'+name});
    return file;
  });
  const [song] = makePlan([['歌名','歌手IP','作词人','作曲人'],['样歌','测试艺人','甲','乙']],assets,method);
  const names = ['歌词文件','成品文件（WAV）','封面文件'];
  const fields = Object.fromEntries([...Object.keys(song.fields),'上传日期',...names].map(name => [name,{id:name,name,type:1}]));
  const rows = Object.fromEntries(['原创','洗歌','二创'].map(category=>[category,{'歌名':'样歌','歌手IP':'测试艺人','制作方式':category}]));
  const writes = [];
  const conditions = [{fieldId:'制作方式',operator:'is',value:method}];
  const table = {
    getRecordsByPage:async ({filter}) => {
      assert.deepEqual(filter.conditions,[{fieldId:'歌名',operator:'is',value:'样歌'},...conditions]);
      const matches=Object.entries(rows).filter(([,record])=>filter.conditions.every(rule=>record[rule.fieldId]===rule.value));
      return {records:matches.map(([recordId,fields])=>({recordId,fields})),hasMore:false};
    },
    getRecordById:async id=>({fields:rows[id]}),
    setRecord:async (id,{fields})=>{writes.push(id);Object.assign(rows[id],fields);},
    getField:async name=>({
      getValue:async id=>rows[id][name],
      setValue:async (id,file)=>{writes.push(id);rows[id][name]=[{name:file.name,size:file.size,token:name}];}
    }),
  };
  const view = {getVisibleRecordIdListByPage:async()=>({recordIds:[method],hasMore:false})};
  const ctx = {table,view,fields,scopeConditions:conditions,guard:async()=>{}};
  const saved = {};
  await uploadSong(ctx,song,saved,()=>{});
  assert.equal(saved.recordId,method);
  assert.deepEqual(writes,[method,method,method,method]);
  for (const [name,row] of Object.entries(rows)) if(name!==method) assert.equal(row['歌词文件'],undefined);
  ctx.guard=async()=>{throw Error('视图已切换');};
  await assert.rejects(uploadSong(ctx,song,saved,()=>{}),/已切换/);
  assert.equal(writes.length,4);
});
}
