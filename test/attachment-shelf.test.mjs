import test from 'node:test';
import assert from 'node:assert/strict';
import {
  UNCLASSIFIED,
  attachmentExt,
  buildShelf,
  categoryCounts,
  classifyAttachment,
  filterShelf,
  isBusinessAttachment,
} from '../src/domain/attachment-shelf.js';

const CATEGORIES = [
  { id: 'panda', name: 'PANDA 船期表', match: { subjectIncludes: ['PANDA'], filenameIncludes: ['rasp'] } },
  { id: 'asl', name: 'ASL 船期表自动下载', match: { subjectIncludes: ['ASL'], filenameIncludes: ['asl'] } },
  {
    id: 'pil',
    name: 'PIL / NANSHA 船期表',
    match: { subjectIncludes: ['NANSHA'], senderIncludes: ['pilship'] },
  },
];

const attachment = (id, filename, extra = {}) => ({
  id,
  filename,
  contentType: 'application/octet-stream',
  size: 1024,
  ...extra,
});

test('图片附件被排除:扩展名、MIME、正文内嵌三种形态', () => {
  assert.equal(isBusinessAttachment(attachment('1', 'logo.png')), false);
  assert.equal(isBusinessAttachment(attachment('2', 'SIGNATURE.JPG')), false);
  assert.equal(isBusinessAttachment(attachment('3', 'photo', { contentType: 'image/png' })), false, 'MIME 是图片也排');
  assert.equal(isBusinessAttachment(attachment('4', 'logo.png', { contentId: 'img001' })), false);
  assert.equal(isBusinessAttachment(attachment('5', 'rasp.pdf')), true);
  assert.equal(isBusinessAttachment(attachment('6', 'schedule.xlsx')), true);
  assert.equal(isBusinessAttachment(attachment('7', '无扩展名')), true);
});

test('扩展名大小写与缺失都不影响判断', () => {
  assert.equal(attachmentExt('A.B.XLSX'), 'xlsx');
  assert.equal(attachmentExt('noext'), '');
});

test('归类:命中主题 / 发件人 / 文件名,发件人证据最重', () => {
  const bySubject = classifyAttachment(CATEGORIES, { subject: 'PANDA 船期表', filename: 'x.pdf' });
  assert.equal(bySubject.category.id, 'panda');
  assert.equal(bySubject.basis, 'subject');

  const byFile = classifyAttachment(CATEGORIES, { subject: '每日更新', filename: 'rasp.pdf' });
  assert.equal(byFile.category.id, 'panda');
  assert.equal(byFile.basis, 'file');

  const bySender = classifyAttachment(CATEGORIES, {
    subject: 'Monthly schedule',
    from: 'William Yang <william.yang@can.pilship.com>',
    filename: 'schedule.pdf',
  });
  assert.equal(bySender.category.id, 'pil');
  assert.equal(bySender.basis, 'sender');

  assert.equal(classifyAttachment(CATEGORIES, { subject: '无关', filename: 'other.pdf' }), null);
});

test('主题与文件名同时命中时压过只命中发件人的规则', () => {
  const categories = [
    { id: 'weak', name: '弱', match: { senderIncludes: ['ship.com'] } },
    { id: 'strong', name: '强', match: { subjectIncludes: ['SLG'], filenameIncludes: ['slg'] } },
  ];
  const hit = classifyAttachment(categories, { subject: 'SLG 船期表', from: 'ops@ship.com', filename: 'SLG-Nov.pdf' });
  assert.equal(hit.category.id, 'strong');
  assert.equal(hit.score, 5);
});

test('buildShelf:排除图片、按时间倒序、认不出的进未分类', () => {
  const messages = [
    {
      uid: '2',
      date: 200,
      subject: 'PANDA 船期表',
      from: 'Logwing <ops@logwing.com>',
      attachments: [attachment('01', 'rasp.pdf', { size: 2000 }), attachment('02', 'logo.png', { contentId: 'c1' })],
    },
    {
      uid: '1',
      date: 100,
      subject: '莫名其妙的一封',
      from: 'someone@example.com',
      attachments: [attachment('01', 'weekly.xlsx'), attachment('02', 'banner.jpg')],
    },
  ];
  const { items, excludedImages } = buildShelf({ messages, categories: CATEGORIES });
  assert.equal(excludedImages, 2);
  assert.equal(items.length, 2);
  assert.deepEqual(
    items.map((item) => item.filename),
    ['rasp.pdf', 'weekly.xlsx'],
    '新的在前',
  );
  assert.equal(items[0].categoryId, 'panda');
  assert.equal(items[1].categoryId, UNCLASSIFIED.id);
  assert.equal(items[1].categoryName, '未分类');
  assert.equal(items[0].uid, '2');
  assert.equal(items[0].attachmentId, '01');
  assert.equal(items[0].ext, 'pdf');
});

test('categoryCounts:有货的排前面,空分类留在后面,未分类有货才出现', () => {
  const { items } = buildShelf({
    messages: [
      { uid: '1', date: 3, subject: 'ASL 船期表更新', from: 'x', attachments: [attachment('01', 'a.xlsx')] },
      { uid: '2', date: 2, subject: 'PANDA 船期表', from: 'x', attachments: [attachment('01', 'rasp.pdf')] },
      { uid: '3', date: 1, subject: 'PANDA 船期表', from: 'x', attachments: [attachment('01', 'rasp-old.pdf')] },
      { uid: '4', date: 1, subject: '杂项', from: 'x', attachments: [attachment('01', 'misc.docx')] },
    ],
    categories: CATEGORIES,
  });
  const counts = categoryCounts(items, CATEGORIES);
  assert.deepEqual(
    counts.map((row) => [row.id, row.count]),
    [
      ['panda', 2],
      ['asl', 1],
      ['unclassified', 1],
      ['pil', 0],
    ],
  );
});

test('filterShelf:按分类与关键字过滤,all 等于不筛分类', () => {
  const { items } = buildShelf({
    messages: [
      { uid: '1', date: 2, subject: 'PANDA 船期表', from: 'Logwing', attachments: [attachment('01', 'rasp.pdf')] },
      { uid: '2', date: 1, subject: 'ASL 船期表更新', from: 'Logwing', attachments: [attachment('01', 'ASL-daily.xlsx')] },
    ],
    categories: CATEGORIES,
  });
  assert.equal(filterShelf(items, { category: 'all' }).length, 2);
  assert.equal(filterShelf(items, { category: 'panda' }).length, 1);
  assert.equal(filterShelf(items, { category: 'panda', q: 'zzz' }).length, 0);
  assert.equal(filterShelf(items, { q: 'ASL' }).length, 1, '关键字打文件名');
  assert.equal(filterShelf(items, { q: '船期表' }).length, 2, '关键字打主题');
  assert.equal(filterShelf(items, { q: 'logwing' }).length, 2, '关键字打发件人');
});
