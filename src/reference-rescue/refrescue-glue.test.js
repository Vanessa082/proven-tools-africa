'use strict';
// Tests the MediaWiki glue against stand-ins (fake mw, API, jQuery and a jsdom page).
// The stand-ins copy behaviour read in MediaWiki's source (research A §3-4). The real check
// is the manual run on hawiki described in docs/admin-guide.md.
const test = require( 'node:test' );
const assert = require( 'node:assert/strict' );
const fs = require( 'node:fs' );
const path = require( 'node:path' );
const { JSDOM } = require( 'jsdom' );
const { createFakeMw } = require( '../test-helpers/fake-mw.js' );
const { createFakeApi } = require( '../test-helpers/fake-api.js' );
const { createFakeJquery } = require( '../test-helpers/fake-jquery.js' );
const glue = require( './refrescue-glue.js' );

const en = JSON.parse( fs.readFileSync( path.join( __dirname, '../../i18n/en.json' ), 'utf8' ) );
const CX = 'An ƙirƙira ta hanyar fassara shafin "[[:en:Special:Redirect/revision/111|Source title]]"';
const PAGE = 'Intro<ref name="a"/> more<ref name="b"/>\n== Manazarta ==\n{{reflist}}';
const SOURCE = 'X<ref name="a">{{cite web|url=https://e.org|title=T}}</ref> Y<ref name="b">{{Cite news|title=N|archive-url=u}}</ref>';

function editPage( text, summary ) {
	return new JSDOM( `<!doctype html><body><form id="editform"><textarea id="wpTextbox1"></textarea>
		<input id="wpSummary" value="${ summary || '' }"><span class="editButtons"><button id="wpDiff" type="button">diff</button></span></form></body>` ).window.document;
}

function setup( opts ) {
	opts = opts || {};
	const doc = opts.doc || editPage( '', opts.summary );
	if ( doc.getElementById( 'wpTextbox1' ) ) {
		doc.getElementById( 'wpTextbox1' ).value = opts.text === undefined ? PAGE : opts.text;
	}
	const mw = createFakeMw( {
		config: Object.assign( {
			wgAction: 'edit', wgNamespaceNumber: 0, wgPageName: 'Shafi', wgCategories: [],
			wgIsProbablyEditable: true, wgContentLanguage: 'ha', wgFormattedNamespaces: { 10: 'Samfuri' }
		}, opts.config || {} ),
		params: opts.params || {}
	} );
	const api = createFakeApi( opts.local || ( ( p ) => {
		if ( p.rvdir === 'newer' ) {
			return { value: { query: { pages: [ { revisions: [ { comment: opts.comment === undefined ? CX : opts.comment } ] } ] } } };
		}
		if ( p.titles && p.redirects ) {
			return { value: { query: { pages: p.titles.split( '|' ).map( ( t ) => ( { title: t } ) ) } } };
		}
		throw new Error( 'unexpected local call' );
	} ) );

	const foreignUrls = [];
	const foreign = createFakeApi(
		opts.foreign || ( () => ( {
			value: {
				query: {
					pages: [
						{
							revisions: [
								{
									slots: { main: { content: SOURCE } }
								}
							]
						}
					]
				}
			}
		} ) )
	);

	const env = {
		mw, document: doc, api, $: createFakeJquery( doc, opts.jq ),
		foreignApi: ( url ) => {
			foreignUrls.push( url );
			return foreign;
		},
		messages: { en }
	};
	const api2 = glue.attach( env );
	return { doc, mw, api, foreign, foreignUrls, fns: api2 };
}

const panelState = ( doc ) => doc.querySelector( '#ptaf-rr-panel .ptaf-rr-report' ).getAttribute( 'data-state' );

// ---- A1 ----
test( 'A1: link appears once on an editable article in the error category, in view mode', () => {
	const doc = new JSDOM( '<!doctype html><body><div id="content"><div id="mw-content-text"></div></div></body>' ).window.document;
	const { mw, fns } = setup( { doc, config: { wgAction: 'view', wgCategories: [ glue.ERROR_CATEGORY ] } } );
	assert.equal( mw.ptafPortletLinks.length, 1 );
	assert.match( mw.ptafPortletLinks[ 0 ].href, /action=edit&refrescue=1/ );
	assert.ok( doc.getElementById( 'ptaf-rr-view-notice' ) );
	assert.equal( fns.addViewLink(), false, 'not added twice' );
	assert.equal( mw.ptafPortletLinks.length, 1 );
} );

test( 'A1: no link when not in the category, not an article, not view, or not editable', () => {
	const cases = [
		{ wgAction: 'view', wgCategories: [] },
		{ wgAction: 'view', wgCategories: [ glue.ERROR_CATEGORY ], wgNamespaceNumber: 2 },
		{ wgAction: 'history', wgCategories: [ glue.ERROR_CATEGORY ] },
		{ wgAction: 'view', wgCategories: [ glue.ERROR_CATEGORY ], wgIsProbablyEditable: false }
	];
	for ( const config of cases ) {
		const doc = new JSDOM( '<!doctype html><body><div id="mw-content-text"></div></body>' ).window.document;
		const { mw } = setup( { doc, config } );
		assert.equal( mw.ptafPortletLinks.length, 0, JSON.stringify( config ) );
	}
} );

// ---- End to end in the editor ----
test( 'fills in the missing references, fills an empty summary, and never saves', async () => {
	const { doc, fns, foreignUrls } = setup();
	const report = await fns.run();
	assert.equal( report.state, 'fixed' );
	const text = doc.getElementById( 'wpTextbox1' ).value;
	assert.match( text, /<ref name="a">\{\{cite web\|url=https:\/\/e\.org\|title=T\}\}<\/ref>/ );
	assert.match( doc.getElementById( 'wpSummary' ).value, /\[\[:en:Special:Redirect\/revision\/111\|Source title\]\]/ );
	assert.deepEqual( foreignUrls, [ 'https://en.wikipedia.org/w/api.php' ] );
	assert.equal( panelState( doc ), 'fixed' );
} );

test( 'auto-runs when opened with refrescue=1', async () => {
	const { doc } = setup( { params: { refrescue: '1' } } );
	await new Promise( ( r ) => {
		setTimeout( r, 20 );
	} );
	assert.match( doc.getElementById( 'wpTextbox1' ).value, /cite web/ );
} );

// ---- Editor protection ----
test( 'does not overwrite editor changes made while references are being retrieved', async () => {
	const { doc, fns } = setup();
	const pending = fns.run();

	// Simulate the editor changing while the asynchronous API requests are pending.
	const newerText = PAGE + '\nA note added by the editor while the lookup was running.';
	doc.getElementById( 'wpTextbox1' ).value = newerText;

	const report = await pending;
	assert.deepEqual( [ report.state, report.errorKey ], [ 'error', 'ptaf-rr-stale' ] );
	assert.equal( doc.getElementById( 'wpTextbox1' ).value, newerText );
	assert.equal( doc.getElementById( 'wpSummary' ).value, '' );
} );

test( 'keeps a summary the user already wrote', async () => {
	const { doc, fns } = setup( { summary: 'my words' } );
	await fns.run();
	assert.equal( doc.getElementById( 'wpSummary' ).value, 'my words' );
} );

test( 'Undo puts the text back exactly and clears our summary', async () => {
	const { doc, fns } = setup();
	await fns.run();
	doc.querySelectorAll( '.ptaf-rr-actions button' )[ 1 ].click();
	assert.equal( doc.getElementById( 'wpTextbox1' ).value, PAGE );
	assert.equal( doc.getElementById( 'wpSummary' ).value, '' );
	assert.equal( panelState( doc ), 'undone' );
} );

test( 'Show changes clicks MediaWiki\'s own diff button', async () => {
	const { doc, fns } = setup();
	await fns.run();
	let clicked = false;
	doc.getElementById( 'wpDiff' ).addEventListener( 'click', () => {
		clicked = true;
	} );
	doc.querySelectorAll( '.ptaf-rr-actions button' )[ 0 ].click();
	assert.equal( clicked, true );
} );

test( 'nothing to fix: friendly message, no API calls, text unchanged', async () => {
	const { doc, fns, api } = setup( { text: 'No refs here' } );
	const report = await fns.run();
	assert.equal( report.state, 'none' );
	assert.equal( api.calls.length, 0 );
	assert.equal( doc.getElementById( 'wpTextbox1' ).value, 'No refs here' );
} );

// ---- A3 ----
test( 'A3: page not made with Content Translation → clear message, text unchanged', async () => {
	const { doc, fns } = setup( { comment: 'Created page with "x"' } );
	const report = await fns.run();
	assert.deepEqual( [ report.state, report.errorKey ], [ 'error', 'ptaf-rr-no-cx' ] );
	assert.equal( doc.getElementById( 'wpTextbox1' ).value, PAGE );
} );

// ---- A4 ----
test( 'A4: deleted source revision → clear message, text unchanged', async () => {
	const { doc, fns } = setup( { foreign: () => ( { value: { query: { badrevids: { 111: {} } } } } ) } );
	const report = await fns.run();
	assert.equal( report.errorKey, 'ptaf-rr-source-gone' );
	assert.equal( doc.getElementById( 'wpTextbox1' ).value, PAGE );
} );

test( 'A4: network failure retries once, then explains; text unchanged', async () => {
	const { doc, fns, foreign } = setup( { foreign: () => ( { reject: { code: 'http', data: {} } } ) } );
	const report = await fns.run();
	assert.equal( report.errorKey, 'ptaf-rr-network' );
	assert.equal( foreign.calls.length, 2 );
	assert.equal( doc.getElementById( 'wpTextbox1' ).value, PAGE );
} );

test( 'A4: the request asks for exactly that revision', async () => {
	const { fns, foreign } = setup();
	await fns.run();
	assert.equal( foreign.calls[ 0 ].revids, 111 );
	assert.equal( foreign.calls[ 0 ].rvslots, 'main' );
} );

// ---- A5 ----
test( 'A5: existing templates give no warning; missing ones warn', async () => {
	const { fns } = setup( { local: ( p ) => {
		if ( p.rvdir === 'newer' ) {
			return { value: { query: { pages: [ { revisions: [ { comment: CX } ] } ] } } };
		}
		return { value: { query: { pages: [ { title: 'Samfuri:Cite web' }, { title: 'Samfuri:Cite news', missing: true } ] } } };
	} } );
	const report = await fns.run();
	const byName = Object.fromEntries( report.templates.map( ( t ) => [ t.template, t.status ] ) );
	assert.deepEqual( byName, { 'Cite web': 'ok', 'Cite news': 'missing' } );
} );

test( 'A5: on yo, old Cite news warns about the ignored archive-url field (through a redirect)', async () => {
	const { fns } = setup( {
		config: { wgContentLanguage: 'yo', wgFormattedNamespaces: { 10: 'Àdàkọ' } },
		local: ( p ) => {
			if ( p.rvdir === 'newer' ) {
				return { value: { query: { pages: [ { revisions: [ { comment: CX } ] } ] } } };
			}
			return { value: { query: {
				redirects: [ { from: 'Àdàkọ:Cite web', to: 'Àdàkọ:Cite web' } ],
				pages: [ { title: 'Àdàkọ:Cite web' }, { title: 'Àdàkọ:Cite news' } ]
			} } };
		}
	} );
	const report = await fns.run();
	const news = report.templates.find( ( t ) => t.template === 'Cite news' );
	assert.deepEqual( [ news.status, news.params ], [ 'legacy', [ 'archive-url' ] ] );
} );

test( 'A5: if the template check fails, the fix still goes ahead with a note', async () => {
	const { doc, fns } = setup( { local: ( p ) => {
		if ( p.rvdir === 'newer' ) {
			return { value: { query: { pages: [ { revisions: [ { comment: CX } ] } ] } } };
		}
		return { reject: { code: 'http', data: {} } };
	} } );
	const report = await fns.run();
	assert.equal( report.templatesUnchecked, true );
	assert.match( doc.getElementById( 'wpTextbox1' ).value, /cite web/ );
} );

// ---- A6/A7 failure safety ----
test( 'if writing the text fails, the original text is restored and the error shown', async () => {
	const { doc, fns } = setup( { jq: { failSet: true, allowValue: PAGE } } );
	const report = await fns.run();
	assert.equal( report.state, 'error' );
	assert.equal( doc.getElementById( 'wpTextbox1' ).value, PAGE );
} );

test( 'messages appear in the user language when translated, English otherwise', async () => {
	const doc = editPage();
	doc.getElementById( 'wpTextbox1' ).value = 'No refs here';
	const mw = createFakeMw( { config: { wgAction: 'edit', wgNamespaceNumber: 0, wgUserLanguage: 'ha', wgCategories: [] } } );
	const env = { mw, document: doc, api: createFakeApi( () => ( {} ) ), $: createFakeJquery( doc ), foreignApi: () => null,
		messages: { en, ha: { 'ptaf-rr-none': 'Babu abin gyarawa (test)' } } };
	await glue.attach( env ).run();
	assert.match( doc.getElementById( 'ptaf-rr-panel' ).textContent, /Babu abin gyarawa \(test\)/ );
	assert.equal( doc.getElementById( 'ptaf-rr-button' ).textContent, en[ 'ptaf-rr-button' ] );
} );

// ---- A8 ----
test( 'A8: visual editor on a broken page shows a notice linking to the source editor', () => {
	const doc = new JSDOM( '<!doctype html><body></body>' ).window.document;
	const { mw } = setup( { doc, config: { wgAction: 'view', wgCategories: [ glue.ERROR_CATEGORY ], wgIsProbablyEditable: false } } );
	mw.hook( 've.activationComplete' ).fire();
	assert.equal( mw.ptafNotifications.length, 1 );
	assert.match( mw.ptafNotifications[ 0 ].content.querySelector( 'a' ).getAttribute( 'href' ), /refrescue=1/ );
} );

test( 'A8: no notice when the page has no reference errors', () => {
	const doc = new JSDOM( '<!doctype html><body></body>' ).window.document;
	const { mw } = setup( { doc, config: { wgAction: 'view', wgCategories: [] } } );
	mw.hook( 've.activationComplete' ).fire();
	assert.equal( mw.ptafNotifications.length, 0 );
} );