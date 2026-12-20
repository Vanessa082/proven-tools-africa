'use strict';
const test = require( 'node:test' );
const assert = require( 'node:assert/strict' );
const fs = require( 'node:fs' );
const path = require( 'node:path' );
const core = require( './refrescue-core.js' );

const keys = ( list ) => list.map( ( o ) => o.group + '|' + o.name ).sort();

// ---- A2: masking ----
test( 'mask keeps length and hides comments, nowiki, pre', () => {
	const text = 'a<!-- <ref name="x">c</ref> -->b<nowiki><ref name="y"/></nowiki>c<pre><ref name="z"/></pre>';
	const masked = core.maskNonWikitext( text );
	assert.equal( masked.length, text.length );
	assert.equal( masked.indexOf( '<ref' ), -1 );
} );

// ---- A2: parseRefs / findOrphans ----
test( 'a self-closing use with no definition is an orphan', () => {
	assert.deepEqual( keys( core.findOrphans( 'A<ref name="a"/> B' ) ), [ '|a' ] );
} );

test( 'regression (orphanrescue bug): a later unnamed ref does not define an earlier self-closing use', () => {
	assert.deepEqual( keys( core.findOrphans( 'A<ref name="a"/> B<ref>{{cite web|url=x}}</ref>' ) ), [ '|a' ] );
} );

test( 'a definition anywhere in the page satisfies the use', () => {
	assert.deepEqual( core.findOrphans( 'A<ref name="a"/> B<ref name="a">{{cite web|url=x}}</ref>' ), [] );
	assert.deepEqual( core.findOrphans( 'B<ref name="a">x</ref> A<ref name="a" />' ), [] );
} );

test( 'a definition inside a comment or nowiki does not count', () => {
	assert.deepEqual( keys( core.findOrphans( 'A<ref name="a"/><!-- <ref name="a">x</ref> -->' ) ), [ '|a' ] );
	assert.deepEqual( keys( core.findOrphans( 'A<ref name="a"/><nowiki><ref name="a">x</ref></nowiki>' ) ), [ '|a' ] );
} );

test( 'list-defined references count as definitions', () => {
	assert.deepEqual( core.findOrphans( 'A<ref name="a"/>\n{{reflist|refs=\n<ref name="a">x</ref>\n}}' ), [] );
	assert.deepEqual( core.findOrphans( 'A<ref name="a"/>\n<references>\n<ref name="a">x</ref>\n</references>' ), [] );
} );

test( 'groups are separate: group="note" a is not plain a', () => {
	assert.deepEqual( keys( core.findOrphans( 'A<ref group="note" name="a"/> B<ref name="a">x</ref>' ) ), [ 'note|a' ] );
} );

test( 'name quoting styles and spacing are read like MediaWiki', () => {
	const t = '<ref name=a/> <ref name = "b c" /> <ref name=\'d\'/> <ref  name="e"group="g"/>';
	assert.deepEqual( keys( core.findOrphans( t ) ), [ 'g|e', '|a', '|b c', '|d' ] );
} );

test( 'entities in names are decoded before comparing', () => {
	assert.deepEqual( core.findOrphans( '<ref name="a&amp;b"/> <ref name="a&b">x</ref>' ), [] );
} );

test( 'auto names like :0 and Hausa letters work', () => {
	assert.deepEqual( keys( core.findOrphans( '<ref name=":0"/> <ref name="ƙasa"/>' ) ), [ '|:0', '|ƙasa' ] );
} );

test( 'an empty <ref name="x"></ref> is a use, not a definition', () => {
	assert.deepEqual( keys( core.findOrphans( '<ref name="x"></ref>' ) ), [ '|x' ] );
} );

test( 'the same orphan used twice is reported once, at its first use', () => {
	const t = 'A<ref name="a"/> B<ref name="a"/>';
	const o = core.findOrphans( t );
	assert.equal( o.length, 1 );
	assert.equal( o[ 0 ].index, 1 );
} );

test( 'unnamed refs and refs without names are ignored', () => {
	assert.deepEqual( core.findOrphans( 'A<ref>x</ref> B<ref group="n">y</ref>' ), [] );
} );

// ---- A3: Content Translation source ----
test( 'extracts the source from a Content Translation summary', () => {
	assert.deepEqual(
		core.extractCxSource( 'An ƙirƙira ta hanyar fassara shafin "[[:en:Special:Redirect/revision/1300021014|Bintou Sanankoua]]"' ),
		{ lang: 'en', revid: 1300021014, title: 'Bintou Sanankoua' }
	);
} );

test( 'accepts simple and other language codes', () => {
	assert.equal( core.extractCxSource( 'x [[:simple:Special:Redirect/revision/5|T]]' ).lang, 'simple' );
	assert.equal( core.extractCxSource( 'x [[:zh-yue:Special:Redirect/revision/5|T]]' ).lang, 'zh-yue' );
} );

test( 'no Content Translation link gives null', () => {
	assert.equal( core.extractCxSource( 'Created page with "..."' ), null );
	assert.equal( core.extractCxSource( '' ), null );
	assert.equal( core.extractCxSource( undefined ), null );
} );

test( 'a link that is not a language code is rejected', () => {
	assert.equal( core.extractCxSource( '[[:evil.example.com:Special:Redirect/revision/5|T]]' ), null );
	assert.equal( core.extractCxSource( '[[:EN:Special:Redirect/revision/5|T]]' ), null );
} );

// ---- A5: templates in a body ----
test( 'finds template names used in a reference body', () => {
	assert.deepEqual( core.templatesIn( '{{cite web |url=x|title={{lang|fr|y}}}} {{ Cite_news|a=b}}' ), [ 'Cite news', 'Cite web', 'Lang' ] );
} );

test( 'a body with no citation template is a note to translate', () => {
	assert.equal( core.isCitation( '{{Cite web|url=x}}' ), true );
	assert.equal( core.isCitation( 'Appearances in the Europa League' ), false );
	assert.equal( core.isCitation( '[https://example.org Example] page' ), true );
} );

// ---- A6: applyFix ----
test( 'upgrades the first use only and keeps group; later uses stay short', () => {
	const page = 'A<ref group="n" name="a" /> B<ref group="n" name="a"/>';
	const src = 'X<ref group="n" name="a">{{cite web|url=u}}</ref>';
	const r = core.rescue( page, src );
	assert.equal( r.text, 'A<ref group="n" name="a">{{cite web|url=u}}</ref> B<ref group="n" name="a"/>' );
	assert.deepEqual( r.fixed.map( ( f ) => f.name ), [ 'a' ] );
} );

test( 'text outside the changed references is byte-identical', () => {
	const page = 'Start ƙ<!-- c --> <ref name="a"/> middle <ref name="b"/> end\n';
	const src = '<ref name="a">{{cite web|url=1}}</ref><ref name="b">{{cite web|url=2}}</ref>';
	const r = core.rescue( page, src );
	const stripped = r.text.replace( '{{cite web|url=1}}</ref>', '/>' ).replace( '{{cite web|url=2}}</ref>', '/>' )
		.replace( '<ref name="a">/>', '<ref name="a"/>' ).replace( '<ref name="b">/>', '<ref name="b"/>' );
	assert.equal( stripped, page );
	assert.deepEqual( core.findOrphans( r.text ), [] );
} );

test( 'definitions missing from the source are reported and left alone', () => {
	const r = core.rescue( 'A<ref name="a"/> B<ref name="z"/>', '<ref name="a">{{cite web|url=1}}</ref>' );
	assert.deepEqual( r.notFound.map( ( o ) => o.name ), [ 'z' ] );
	assert.match( r.text, /<ref name="z"\/>/ );
} );

test( 'a found definition without a citation template is flagged to translate', () => {
	const r = core.rescue( 'A<ref name="a"/>', '<ref name="a">Appearances in the Europa League</ref>' );
	assert.equal( r.fixed[ 0 ].isNote, true );
	assert.deepEqual( r.notes.map( ( n ) => n.name ), [ 'a' ] );
} );

test( 'running twice changes nothing the second time', () => {
	const src = '<ref name="a">{{cite web|url=1}}</ref>';
	const once = core.rescue( 'A<ref name="a"/>', src );
	const twice = core.rescue( once.text, src );
	assert.equal( twice.text, once.text );
	assert.equal( twice.fixed.length, 0 );
} );

test( 'nothing to fix gives the same text and empty lists', () => {
	const r = core.rescue( 'Plain text', '' );
	assert.equal( r.text, 'Plain text' );
	assert.deepEqual( [ r.fixed.length, r.notFound.length, r.orphans.length ], [ 0, 0, 0 ] );
} );

// ---- Real pages (CC BY-SA 4.0, see fixtures/*/meta.json) ----
const dir = path.join( __dirname, 'fixtures' );
for ( const name of fs.readdirSync( dir ) ) {
	const base = path.join( dir, name );
	const meta = JSON.parse( fs.readFileSync( path.join( base, 'meta.json' ), 'utf8' ) );
	const page = fs.readFileSync( path.join( base, 'page.wikitext' ), 'utf8' );
	const source = fs.readFileSync( path.join( base, 'source.wikitext' ), 'utf8' );
	test( `real page ${ name }: finds the orphans the wiki reports, and rescues them from the source`, () => {
		assert.deepEqual( keys( core.findOrphans( page ) ), meta.expectedOrphans.slice().sort() );
		assert.deepEqual( core.extractCxSource( meta.firstRevision.comment ), meta.source );
		const r = core.rescue( page, source );
		assert.equal( r.notFound.length, 0, 'all orphans found in source' );
		assert.deepEqual( keys( core.findOrphans( r.text ) ), [] );
	} );
}
// ---- T449747: missing notes-list warning (failing-first) ----
test( 'Ibrahima Cissé reports missing notes-list group without inserting one', () => {
	const base = path.join( __dirname, 'fixtures', 'ha-ibrahima-cisse' );
	const page = fs.readFileSync( path.join( base, 'page.wikitext' ), 'utf8' );
	const source = fs.readFileSync( path.join( base, 'source.wikitext' ), 'utf8' );
	const r = core.rescue( page, source );

	assert.deepEqual( r.missingNoteGroups, [ 'lower-alpha' ] );
	assert.doesNotMatch( r.text, /<references\b[^>]*\bgroup\s*=\s*["']?lower-alpha/i );
	assert.doesNotMatch( r.text, /\{\{\s*notelist\b/i );
} );
