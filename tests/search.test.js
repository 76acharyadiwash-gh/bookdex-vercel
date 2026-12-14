const test = require('node:test');
const assert = require('node:assert/strict');

const { _internals } = require('../api/search.js');
const {
  decodeEntities,
  cleanSearchText,
  normalizeKey,
  pickGenre,
  normalizeGoogle,
  normalizeOpenLibrary,
  dedupe,
} = _internals;

test('cleanSearchText strips tags, decodes entities, collapses whitespace, truncates', () => {
  const input = '  <b>Hello</b>&nbsp;&amp;  &#39;world&#39;   ';
  assert.equal(cleanSearchText(input), "Hello & 'world'");
  const long = 'a'.repeat(20);
  assert.equal(cleanSearchText(long, 10), 'aaaaaaaaaa…');
});

test('pickGenre prefers specific category over generic', () => {
  assert.equal(pickGenre(['Fiction', 'Fantasy / Epic'], []), 'Fantasy');
  assert.equal(pickGenre(['General'], ['History', 'World War, 1939-1945']), 'World War');
  assert.equal(pickGenre([], []), '');
});

test('normalizeGoogle maps volume and upgrades cover URL', () => {
  const item = {
    id: 'abc123',
    volumeInfo: {
      title: '  The   Hobbit ',
      authors: ['J.R.R. Tolkien', 'Editor Name'],
      description: '<p>A <b>hobbit</b> goes on an adventure.</p>',
      pageCount: 310,
      categories: ['Fiction', 'Fantasy'],
      imageLinks: { thumbnail: 'http://books.google.com/cover.jpg' },
      industryIdentifiers: [{ type: 'ISBN_10', identifier: '0001' }, { type: 'ISBN_13', identifier: '9780000000000' }],
      publishedDate: '1937-09-21',
    },
  };
  const out = normalizeGoogle(item);
  assert.deepEqual(out, {
    key: 'google:abc123',
    title: 'The Hobbit',
    author: 'J.R.R. Tolkien, Editor Name',
    description: 'A hobbit goes on an adventure.',
    pages: 310,
    genre: 'Fantasy',
    coverUrl: 'https://books.google.com/cover.jpg',
    publishedDate: '1937',
    isbn: '9780000000000',
  });
});

test('normalizeOpenLibrary maps doc and builds cover URL', () => {
  const doc = {
    key: '/works/OL1W',
    title: 'Dune',
    author_name: ['Frank Herbert'],
    first_publish_year: 1965,
    number_of_pages_median: 412,
    cover_i: 12345,
    subject: ['Fiction', 'Science Fiction'],
    first_sentence: ['A beginning.'],
    isbn: ['0441172717', '9780441172719'],
  };
  const out = normalizeOpenLibrary(doc);
  assert.equal(out.key, 'openlibrary:/works/OL1W');
  assert.equal(out.title, 'Dune');
  assert.equal(out.author, 'Frank Herbert');
  assert.equal(out.coverUrl, 'https://covers.openlibrary.org/b/id/12345-L.jpg');
  assert.equal(out.publishedDate, '1965');
  assert.equal(out.isbn, '9780441172719');
  assert.equal(out.genre, 'Science Fiction');
});

test('dedupe removes duplicate title/author pairs and keeps first', () => {
  const items = [
    { title: 'Dune', author: 'Frank Herbert', key: '1' },
    { title: '  dune ', author: 'frank herbert', key: '2' },
    { title: 'Dune', author: 'Someone Else', key: '3' },
    null,
    { title: '', author: 'Nobody', key: '4' },
  ];
  const out = dedupe(items);
  assert.deepEqual(out.map(x => x.key), ['1', '3']);
});
