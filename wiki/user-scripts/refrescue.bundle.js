/**
 * Reference Rescue (refrescue.bundle.js), part of "Proven tools for African Wikipedias".
 * Generated from the repository by scripts/build-wiki.js: do not edit on-wiki, edit src/ and rebuild.
 * Code licence: MIT. Source, tests and docs: see the gadget's documentation page.
 */
// Try it: add this line to your own User:<you>/common.js (only you are affected):
// mw.loader.load( '/w/index.php?title=User:<you>/refrescue.js&action=raw&ctype=text/javascript' );
( function () {
	'use strict';
	var modules = {
	'./refrescue.js': function ( module, exports, require ) {
/**
 * Reference Rescue: entry point on the wiki. Wires real MediaWiki objects into the glue.
 * Never saves anything: it fills the source editor and the summary; the user publishes.
 */
'use strict';
/* global $ */

require( './refrescue-glue.js' ).attach( {
	mw: mw,
	$: $,
	document: document,
	api: new mw.Api(),
	foreignApi: function ( url ) {
		// anonymous: no cookies or login are sent to the other wiki (origin=*).
		return new mw.ForeignApi( url, { anonymous: true } );
	},
	messages: require( './refrescue-messages.json' )
} );

	},
	'./refrescue-glue.js': function ( module, exports, require ) {
/**
 * Reference Rescue: connects the pure core and the UI to MediaWiki.
 *
 * Everything it touches is passed in (env), so tests can use stand-ins:
 *   env.mw         mediaWiki
 *   env.$          jQuery (with jquery.textSelection)
 *   env.document   document
 *   env.api        new mw.Api() for this wiki
 *   env.foreignApi function ( url ) -> object with get( params ), anonymous (no cookies)
 *   env.messages   { en: {...}, ha: {...}, ... } bundled message catalogs
 *
 * The tool never saves: it fills the editor and the summary, and the user publishes.
 */
'use strict';

const core = require( './refrescue-core.js' );
const ui = require( './refrescue-ui.js' );
const i18n = require( './ptaf-i18n.js' );
const notice = require( './ptaf-notice.js' );

// Untranslated on ha, ig and yo (FACT: allmessages cite-tracking-category-cite-error).
const ERROR_CATEGORY = 'Pages with reference errors';
const TIMEOUT_MS = 20000;
// Older local templates that silently ignore some fields (FACT for yo, research A §5).
const LEGACY_TEMPLATES = {
	yo: {
		'Cite news': [ 'archive-url', 'url-status', 'website' ],
		'Cite book': [ 'archive-url', 'url-status', 'website' ]
	}
};

/**
 * Turn a jQuery/mw.Api promise into a native one that rejects with { code, data }.
 *
 * @param {Object} thenable
 * @return {Promise}
 */
function toPromise( thenable ) {
	return new Promise( ( resolve, reject ) => {
		thenable.then( resolve, ( code, data ) => {
			reject( { code: code, data: data } );
		} );
	} );
}

/**
 * @param {Promise} promise
 * @param {number} ms
 * @return {Promise}
 */
function withTimeout( promise, ms ) {
	return new Promise( ( resolve, reject ) => {
		const timer = setTimeout( () => {
			reject( { code: 'timeout' } );
		}, ms );
		promise.then( ( v ) => {
			clearTimeout( timer );
			resolve( v );
		}, ( e ) => {
			clearTimeout( timer );
			reject( e );
		} );
	} );
}

/**
 * A problem we explain with one of our messages.
 *
 * @param {string} key
 * @param {string} [detail]
 * @return {Error}
 */
function userError( key, detail ) {
	const e = new Error( key );
	e.ptafKey = key;
	e.ptafDetail = detail;
	return e;
}

/**
 * @param {Object} env
 * @return {Object} The functions, exposed for tests
 */
function attach( env ) {
	const mw = env.mw;
	const doc = env.document;
	i18n.setup( mw, env.messages );

	function msg() {
		return mw.message.apply( null, arguments ).text();
	}

	function hasErrorCategory() {
		return ( mw.config.get( 'wgCategories' ) || [] ).includes( ERROR_CATEGORY );
	}

	function editUrl() {
		return mw.util.getUrl( mw.config.get( 'wgPageName' ), { action: 'edit', refrescue: '1' } );
	}

	// ---- A1: link on broken pages ----
	function addViewLink() {
		if ( doc.getElementById( 'ptaf-rr-view-notice' ) ) {
			return false;
		}
		mw.util.addPortletLink( 'p-cactions', editUrl(), msg( 'ptaf-rr-link' ), 'ptaf-rr-link', msg( 'ptaf-rr-link-tooltip' ) );
		const content = doc.getElementById( 'mw-content-text' );
		if ( content && content.parentNode ) {
			const box = notice.build( doc, {
				id: 'ptaf-rr-view-notice',
				type: 'notice',
				parts: [ msg( 'ptaf-rr-view-notice' ) + ' ', { text: msg( 'ptaf-rr-link' ), href: editUrl() } ]
			} );
			content.parentNode.insertBefore( box, content );
		}
		return true;
	}

	// ---- A3: Content Translation source ----
	function findSource() {
		return toPromise( env.api.get( {
			action: 'query',
			prop: 'revisions',
			titles: mw.config.get( 'wgPageName' ),
			rvdir: 'newer',
			rvlimit: 1,
			rvprop: 'ids|comment|tags',
			formatversion: 2
		} ) ).then( ( data ) => {
			const page = data && data.query && data.query.pages && data.query.pages[ 0 ];
			const rev = page && page.revisions && page.revisions[ 0 ];
			const src = core.extractCxSource( rev && rev.comment );
			if ( !src ) {
				throw userError( 'ptaf-rr-no-cx' );
			}
			src.url = 'https://' + src.lang + '.wikipedia.org/wiki/Special:Redirect/revision/' + src.revid;
			return src;
		} );
	}

	// ---- A4: source fetcher (anonymous, one retry on network problems) ----
	function fetchSource( src, attempt ) {
		attempt = attempt || 1;
		const foreign = env.foreignApi( 'https://' + src.lang + '.wikipedia.org/w/api.php' );
		return withTimeout( toPromise( foreign.get( {
			action: 'query',
			prop: 'revisions',
			revids: src.revid,
			rvprop: 'content',
			rvslots: 'main',
			formatversion: 2
		} ) ), TIMEOUT_MS ).then( ( data ) => {
			const page = data && data.query && data.query.pages && data.query.pages[ 0 ];
			const rev = page && page.revisions && page.revisions[ 0 ];
			const main = rev && rev.slots && rev.slots.main;
			if ( !main || typeof main.content !== 'string' ) {
				throw userError( 'ptaf-rr-source-gone' );
			}
			return main.content;
		}, ( err ) => {
			if ( err && ( err.code === 'http' || err.code === 'timeout' ) ) {
				if ( attempt < 2 ) {
					return fetchSource( src, attempt + 1 );
				}
				throw userError( 'ptaf-rr-network' );
			}
			if ( err && err.code === 'badrevids' ) {
				throw userError( 'ptaf-rr-source-gone' );
			}
			throw err;
		} );
	}

	// ---- A5: template checker ----
	function checkTemplates( fixed ) {
		const all = {};
		fixed.forEach( ( f ) => {
			f.templates.forEach( ( t ) => {
				all[ t ] = all[ t ] || [];
				all[ t ].push( f.body );
			} );
		} );
		const names = Object.keys( all );
		if ( !names.length ) {
			return Promise.resolve( [] );
		}
		const nsName = ( mw.config.get( 'wgFormattedNamespaces' ) || {} )[ 10 ] || 'Template';
		const legacy = LEGACY_TEMPLATES[ mw.config.get( 'wgContentLanguage' ) ] || {};
		return toPromise( env.api.get( {
			action: 'query',
			titles: names.map( ( n ) => nsName + ':' + n ).join( '|' ),
			redirects: 1,
			formatversion: 2
		} ) ).then( ( data ) => {
			const q = data.query || {};
			const map = {};
			( q.normalized || [] ).concat( q.redirects || [] ).forEach( ( r ) => {
				map[ r.from ] = r.to;
			} );
			const byTitle = {};
			( q.pages || [] ).forEach( ( p ) => {
				byTitle[ p.title ] = p;
			} );
			return names.map( ( n ) => {
				let title = nsName + ':' + n;
				let seen = 0;
				while ( map[ title ] && seen++ < 5 ) {
					title = map[ title ];
				}
				const page = byTitle[ title ];
				if ( !page || page.missing ) {
					return { template: n, status: 'missing', params: [] };
				}
				const resolved = title.slice( title.indexOf( ':' ) + 1 );
				const ignored = ( legacy[ resolved ] || [] ).filter( ( param ) => {
					const re = new RegExp( '\\|\\s*' + param.replace( /-/g, '\\-' ) + '\\s*=' );
					return all[ n ].some( ( body ) => re.test( body ) );
				} );
				return { template: n, status: ignored.length ? 'legacy' : 'ok', params: ignored };
			} );
		} );
	}

	// ---- A7: panel ----
	function panelHost() {
		let host = doc.getElementById( 'ptaf-rr-panel' );
		if ( !host ) {
			host = doc.createElement( 'div' );
			host.id = 'ptaf-rr-panel';
			const box = doc.getElementById( 'wpTextbox1' );
			const anchor = ( box && box.closest( '.wikiEditor-ui' ) ) || box;
			if ( anchor && anchor.parentNode ) {
				anchor.parentNode.insertBefore( host, anchor );
			} else {
				doc.body.appendChild( host );
			}
		}
		return host;
	}

	function show( report, handlers ) {
		const host = panelHost();
		while ( host.firstChild ) {
			host.removeChild( host.firstChild );
		}
		host.appendChild( ui.renderReport( doc, msg, report, handlers ) );
	}

	function textbox() {
		return env.$( '#wpTextbox1' );
	}

	/**
	 * Run Reference Rescue on the text in the source editor.
	 *
	 * @return {Promise<Object>} The report that was shown
	 */
	function run() {
		const $box = textbox();
		const original = $box.textSelection( 'getContents' );
		const summaryBox = doc.getElementById( 'wpSummary' );
		show( { state: 'working' } );
		if ( !core.findOrphans( original ).length ) {
			const none = { state: 'none' };
			show( none );
			return Promise.resolve( none );
		}
		let source;
		let result;
		return findSource().then( ( src ) => {
			source = src;
			return fetchSource( src );
		} ).then( ( sourceText ) => {
			result = core.rescue( original, sourceText );
			if ( !result.fixed.length ) {
				return [];
			}
			return checkTemplates( result.fixed ).catch( () => null );
		} ).then( ( templates ) => {
			const report = {
				state: 'fixed',
				source: source,
				fixed: result.fixed,
				notFound: result.notFound,
				templates: templates || [],
				templatesUnchecked: templates === null
			};
			let summarySet = false;
			if ( result.fixed.length ) {
				// API requests are asynchronous. Do not overwrite text the editor changed
				// while Reference Rescue was retrieving the source references.
				if ( $box.textSelection( 'getContents' ) !== original ) {
					throw userError( 'ptaf-rr-stale' );
				}
				try {
					$box.textSelection( 'setContents', result.text );
				} catch ( e ) {
					$box.textSelection( 'setContents', original );
					throw e;
				}
				if ( summaryBox && summaryBox.value.trim() === '' ) {
					summaryBox.value = msg( 'ptaf-rr-summary', result.fixed.length, source.lang, source.revid, source.title );
					summarySet = true;
				}
			}
			show( report, {
				onShowChanges: function () {
					const diff = doc.getElementById( 'wpDiff' );
					if ( diff ) {
						diff.click();
					}
				},
				onUndo: function () {
					$box.textSelection( 'setContents', original );
					if ( summarySet && summaryBox ) {
						summaryBox.value = '';
					}
					show( { state: 'undone' } );
				}
			} );
			return report;
		} ).catch( ( err ) => {
			const report = err && err.ptafKey ?
				{ state: 'error', errorKey: err.ptafKey } :
				{ state: 'error', errorKey: 'ptaf-rr-failed', errorDetail: String( ( err && ( err.message || err.code ) ) || err ) };
			if ( !err || !err.ptafKey ) {
				mw.log.error( 'Reference Rescue', err );
			}
			show( report );
			return report;
		} );
	}

	function addEditButton() {
		if ( doc.getElementById( 'ptaf-rr-button' ) ) {
			return;
		}
		const b = doc.createElement( 'button' );
		b.type = 'button';
		b.id = 'ptaf-rr-button';
		b.className = 'cdx-button';
		b.textContent = msg( 'ptaf-rr-button' );
		b.addEventListener( 'click', () => {
			run();
		} );
		const diff = doc.getElementById( 'wpDiff' );
		if ( diff && diff.parentNode ) {
			diff.parentNode.insertBefore( b, diff.nextSibling );
		} else {
			panelHost().appendChild( b );
		}
	}

	// ---- A8: visual-editor notice ----
	function veNotice() {
		if ( !hasErrorCategory() ) {
			return null;
		}
		const box = notice.build( doc, {
			type: 'notice',
			parts: [ msg( 'ptaf-rr-ve-notice' ) + ' ', { text: msg( 'ptaf-rr-ve-switch' ), href: editUrl() } ]
		} );
		mw.notify( box, { autoHide: false, tag: 'ptaf-rr-ve' } );
		return box;
	}

	const action = mw.config.get( 'wgAction' );
	const isArticle = mw.config.get( 'wgNamespaceNumber' ) === 0;
	if ( isArticle && action === 'view' && hasErrorCategory() && mw.config.get( 'wgIsProbablyEditable' ) ) {
		addViewLink();
	}
	if ( isArticle && ( action === 'edit' || action === 'submit' ) && doc.getElementById( 'wpTextbox1' ) ) {
		addEditButton();
		if ( mw.util.getParamValue( 'refrescue' ) === '1' ) {
			run();
		}
	}
	mw.hook( 've.activationComplete' ).add( veNotice );

	return { run: run, addViewLink: addViewLink, veNotice: veNotice, checkTemplates: checkTemplates, fetchSource: fetchSource, findSource: findSource };
}

module.exports = { attach: attach, ERROR_CATEGORY: ERROR_CATEGORY };

	},
	'./refrescue-core.js': function ( module, exports, require ) {
/**
 * Reference Rescue: the pure part (text in, data out). No MediaWiki, no DOM.
 *
 * Finds named references that are used but never defined ("orphans"), finds the
 * Content Translation source of a page from its creation edit summary, and copies the
 * missing definitions from the source wikitext into the page.
 *
 * Written from scratch. The idea of "upgrade the first self-closing use into the full
 * definition" comes from en:User:Dahawk04/orphanrescue.js (CC0); its parser is not reused
 * because it lets a self-closing use run on to a later </ref> (see the regression test).
 */
'use strict';

// Content Translation's creation summary always contains this link (FACT:
// ApiContentTranslationPublish.php:96-104). The sentence around it varies by language.
const CX_LINK = /\[\[:([a-z][a-z0-9-]*):Special:Redirect\/revision\/(\d+)\|([^\]]*)\]\]/;

const { maskNonWikitext } = require( './ptaf-mask.js' );

const REF_OPEN = /<ref\b([^>]*?)(\/)?>/gi;
const REF_CLOSE = /<\/ref\s*>/gi;
const ATTR = /([a-zA-Z]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'/>]+))/g;

/**
 * Decode the HTML entities MediaWiki decodes in ref names, and trim.
 *
 * @param {string} s
 * @return {string}
 */
function decodeName( s ) {
	const named = { amp: '&', quot: '"', lt: '<', gt: '>', apos: '\'', nbsp: ' ' };
	return s.replace( /&(#x[0-9a-fA-F]+|#[0-9]+|[a-zA-Z]+);/g, ( m, e ) => {
		if ( e[ 0 ] === '#' ) {
			const code = e[ 1 ] === 'x' || e[ 1 ] === 'X' ? parseInt( e.slice( 2 ), 16 ) : parseInt( e.slice( 1 ), 10 );
			return code > 0 && code < 0x110000 ? String.fromCodePoint( code ) : m;
		}
		return Object.prototype.hasOwnProperty.call( named, e ) ? named[ e ] : m;
	} ).trim();
}

/**
 * @param {string} attrText
 * @return {{name: string|null, group: string}}
 */
function readAttrs( attrText ) {
	let name = null;
	let group = '';
	let m;
	ATTR.lastIndex = 0;
	while ( ( m = ATTR.exec( attrText ) ) !== null ) {
		const key = m[ 1 ].toLowerCase();
		const value = m[ 2 ] !== undefined ? m[ 2 ] : ( m[ 3 ] !== undefined ? m[ 3 ] : m[ 4 ] );
		if ( key === 'name' ) {
			name = decodeName( value );
		} else if ( key === 'group' ) {
			group = decodeName( value );
		}
	}
	return { name: name === '' ? null : name, group: group };
}

/**
 * Find the end of a {{...}} starting at `start` (balanced braces), or -1.
 *
 * @param {string} text
 * @param {number} start Index of the opening "{{"
 * @return {number} Index just after the closing "}}"
 */
function templateEnd( text, start ) {
	let depth = 0;
	for ( let i = start; i < text.length - 1; i++ ) {
		if ( text[ i ] === '{' && text[ i + 1 ] === '{' ) {
			depth++;
			i++;
		} else if ( text[ i ] === '}' && text[ i + 1 ] === '}' ) {
			depth--;
			i++;
			if ( depth === 0 ) {
				return i + 1;
			}
		}
	}
	return -1;
}

/**
 * Regions where refs without a group attribute inherit a list's group:
 * <references group="x">...</references> and {{reflist|group=x|refs=...}}.
 *
 * @param {string} masked
 * @return {{start: number, end: number, group: string}[]}
 */
function groupRegions( masked ) {
	const regions = [];
	let m;
	const refsTag = /<references\b([^>]*)>([\s\S]*?)<\/references\s*>/gi;
	while ( ( m = refsTag.exec( masked ) ) !== null ) {
		regions.push( { start: m.index, end: m.index + m[ 0 ].length, group: readAttrs( m[ 1 ] ).group } );
	}
	const listTpl = /\{\{\s*(?:reflist|references|notelist)\s*\|/gi;
	while ( ( m = listTpl.exec( masked ) ) !== null ) {
		const end = templateEnd( masked, m.index );
		if ( end > 0 ) {
			const body = masked.slice( m.index, end );
			const g = /\|\s*group\s*=\s*([^|}]*)/i.exec( body );
			regions.push( { start: m.index, end: end, group: g ? decodeName( g[ 1 ] ) : '' } );
		}
	}
	return regions;
}

/**
 * The group a ref without its own group attribute inherits from an enclosing list.
 *
 * @param {{start: number, end: number, group: string}[]} regions
 * @param {number} index Position of the ref
 * @param {string} fallback
 * @return {string}
 */
function inheritedGroup( regions, index, fallback ) {
	let group = fallback;
	regions.forEach( ( r ) => {
		if ( index > r.start && index < r.end && r.group ) {
			group = r.group;
		}
	} );
	return group;
}

/**
 * Parse every <ref> in the text.
 *
 * @param {string} text Wikitext
 * @return {{defs: Map<string, {group: string, name: string, body: string, index: number}>,
 *   uses: {group: string, name: string, index: number, tag: string, end: number, selfClosing: boolean}[]}}
 */
function parseRefs( text ) {
	const masked = maskNonWikitext( text );
	const regions = groupRegions( masked );
	const defs = new Map();
	const uses = [];
	let m;
	REF_OPEN.lastIndex = 0;
	while ( ( m = REF_OPEN.exec( masked ) ) !== null ) {
		const attrs = readAttrs( m[ 1 ] );
		const index = m.index;
		const openEnd = index + m[ 0 ].length;
		const group = /\bgroup\s*=/i.test( m[ 1 ] ) ? attrs.group : inheritedGroup( regions, index, attrs.group );
		if ( m[ 2 ] === '/' ) {
			if ( attrs.name !== null ) {
				uses.push( { group: group, name: attrs.name, index: index, tag: m[ 0 ], end: openEnd, selfClosing: true } );
			}
			continue;
		}
		// Pair this opening with its own next </ref> (not one belonging to a later ref).
		REF_CLOSE.lastIndex = openEnd;
		const close = REF_CLOSE.exec( masked );
		if ( !close ) {
			break;
		}
		const body = text.slice( openEnd, close.index );
		const closeEnd = close.index + close[ 0 ].length;
		REF_OPEN.lastIndex = closeEnd;
		if ( attrs.name === null ) {
			continue;
		}
		const key = group + '|' + attrs.name;
		if ( body.trim() === '' ) {
			uses.push( { group: group, name: attrs.name, index: index, tag: text.slice( index, closeEnd ), end: closeEnd, selfClosing: false } );
		} else if ( !defs.has( key ) ) {
			defs.set( key, { group: group, name: attrs.name, body: body, index: index } );
		}
	}
	return { defs: defs, uses: uses };
}

/**
 * Named references used but never defined, each once, at its first use.
 *
 * @param {string} text
 * @return {{group: string, name: string, index: number, tag: string, end: number, selfClosing: boolean}[]}
 */
function findOrphans( text ) {
	const parsed = parseRefs( text );
	const seen = {};
	return parsed.uses.filter( ( u ) => {
		const key = u.group + '|' + u.name;
		if ( parsed.defs.has( key ) || seen[ key ] ) {
			return false;
		}
		seen[ key ] = true;
		return true;
	} );
}

/**
 * Read the Content Translation source from a creation edit summary.
 *
 * @param {string} [comment]
 * @return {{lang: string, revid: number, title: string}|null}
 */
function extractCxSource( comment ) {
	if ( typeof comment !== 'string' ) {
		return null;
	}
	const m = CX_LINK.exec( comment );
	if ( !m ) {
		return null;
	}
	const revid = Number( m[ 2 ] );
	if ( !Number.isSafeInteger( revid ) || revid <= 0 ) {
		return null;
	}
	return { lang: m[ 1 ], revid: revid, title: m[ 3 ] };
}

/**
 * Normalised names of templates used in a piece of wikitext.
 *
 * @param {string} body
 * @return {string[]} Sorted, unique, first letter upper case
 */
function templatesIn( body ) {
	const names = {};
	const re = /\{\{\s*([^{}|]+?)\s*(?:\||\}\})/g;
	let m;
	while ( ( m = re.exec( body ) ) !== null ) {
		const raw = m[ 1 ].replace( /_/g, ' ' ).replace( /\s+/g, ' ' ).trim();
		if ( raw === '' || raw[ 0 ] === '#' || raw.includes( ':' ) ) {
			continue;
		}
		names[ raw[ 0 ].toUpperCase() + raw.slice( 1 ) ] = true;
		re.lastIndex = m.index + 2;
	}
	return Object.keys( names ).sort();
}

/**
 * Does a reference body look like a citation (rather than an explanatory note)?
 *
 * @param {string} body
 * @return {boolean}
 */
function isCitation( body ) {
	if ( /https?:\/\//i.test( body ) ) {
		return true;
	}
	return templatesIn( body ).some( ( t ) => /^(cite|citation|webarchive|harvnb|sfn|isbn|doi)/i.test( t ) );
}

/**
 * Copy definitions of orphaned references from the source wikitext into the page.
 *
 * @param {string} page Wikitext of the page being edited
 * @param {string} source Wikitext of the Content Translation source revision
 * @return {{text: string, orphans: Array, fixed: Array, notFound: Array, notes: Array}}
 */
function rescue( page, source ) {
	const orphans = findOrphans( page );
	const sourceDefs = parseRefs( source || '' ).defs;
	const fixed = [];
	const notFound = [];
	const edits = [];
	orphans.forEach( ( o ) => {
		const def = sourceDefs.get( o.group + '|' + o.name );
		if ( !def ) {
			notFound.push( o );
			return;
		}
		const replacement = o.selfClosing ?
			o.tag.replace( /\s*\/>$/, '>' ) + def.body + '</ref>' :
			o.tag.replace( /<\/ref\s*>$/i, '' ).replace( /\s*$/, '' ).replace( />\s*$/, '>' ) + def.body + '</ref>';
		edits.push( { start: o.index, end: o.end, replacement: replacement } );
		fixed.push( {
			group: o.group,
			name: o.name,
			body: def.body,
			templates: templatesIn( def.body ),
			isNote: !isCitation( def.body )
		} );
	} );
	// Apply from the end backwards so earlier indexes stay valid.
	let text = page;
	edits.sort( ( a, b ) => b.start - a.start ).forEach( ( e ) => {
		text = text.slice( 0, e.start ) + e.replacement + text.slice( e.end );
	} );
	return {
		text: text,
		orphans: orphans,
		fixed: fixed,
		notFound: notFound,
		notes: fixed.filter( ( f ) => f.isNote )
	};
}

module.exports = {
	maskNonWikitext: maskNonWikitext,
	parseRefs: parseRefs,
	findOrphans: findOrphans,
	extractCxSource: extractCxSource,
	templatesIn: templatesIn,
	isCitation: isCitation,
	rescue: rescue
};

	},
	'./refrescue-ui.js': function ( module, exports, require ) {
/**
 * Reference Rescue: what the editor sees. Pure DOM, no MediaWiki calls, so the same code
 * runs in the gadget and in Storybook.
 */
'use strict';

const notice = require( './ptaf-notice.js' );

const LINK_MARK = '\u0001';

/**
 * Build a message where $1 is a link (msg is called with a marker, then split).
 *
 * @param {Function} msg (key, ...params) -> plain text
 * @param {string} key
 * @param {{text: string, href: string}} link
 * @param {Array} rest Remaining parameters ($2, $3...)
 * @return {Array} Notice parts
 */
function withLink( msg, key, link, rest ) {
	const text = msg.apply( null, [ key, LINK_MARK ].concat( rest ) );
	const pieces = text.split( LINK_MARK );
	const parts = [];
	pieces.forEach( ( piece, i ) => {
		if ( i > 0 ) {
			parts.push( link );
		}
		if ( piece ) {
			parts.push( piece );
		}
	} );
	return parts;
}

/**
 * @param {Document} doc
 * @param {string} label
 * @param {Function} onClick
 * @param {boolean} [primary]
 * @return {HTMLButtonElement}
 */
function button( doc, label, onClick, primary ) {
	const b = doc.createElement( 'button' );
	b.type = 'button';
	b.className = 'cdx-button' + ( primary ? ' cdx-button--action-progressive cdx-button--weight-primary' : '' );
	b.textContent = label;
	b.addEventListener( 'click', onClick );
	return b;
}

/**
 * @param {Document} doc
 * @param {string} text
 * @return {HTMLElement}
 */
function para( doc, text ) {
	const p = doc.createElement( 'p' );
	p.textContent = text;
	return p;
}

/**
 * Render the result panel for one run.
 *
 * @param {Document} doc
 * @param {Function} msg (key, ...params) -> text
 * @param {Object} report
 * @param {'working'|'none'|'fixed'|'error'|'undone'} report.state
 * @param {string} [report.errorKey] Message key for state 'error'
 * @param {string} [report.errorDetail] $1 for ptaf-rr-failed
 * @param {Object} [report.source] { lang, revid, title, url }
 * @param {Array} [report.fixed] [{ name, group, body, isNote }]
 * @param {Array} [report.notFound] [{ name, group }]
 * @param {Array} [report.templates] [{ template, status: 'ok'|'missing'|'legacy', params: [] }]
 * @param {boolean} [report.templatesUnchecked]
 * @param {Object} [handlers] { onShowChanges, onUndo }
 * @return {HTMLElement}
 */
function renderReport( doc, msg, report, handlers ) {
	handlers = handlers || {};
	const wrap = doc.createElement( 'div' );
	wrap.className = 'ptaf-rr-report';
	wrap.setAttribute( 'data-state', report.state );

	if ( report.state === 'working' ) {
		wrap.appendChild( notice.build( doc, { type: 'notice', parts: [ msg( 'ptaf-rr-working' ) ] } ) );
		return wrap;
	}
	if ( report.state === 'none' ) {
		wrap.appendChild( notice.build( doc, { type: 'success', parts: [ msg( 'ptaf-rr-none' ) ], closeLabel: msg( 'ptaf-close' ) } ) );
		return wrap;
	}
	if ( report.state === 'undone' ) {
		wrap.appendChild( notice.build( doc, { type: 'notice', parts: [ msg( 'ptaf-rr-undone' ) ], closeLabel: msg( 'ptaf-close' ) } ) );
		return wrap;
	}
	if ( report.state === 'error' ) {
		const errorText = report.errorKey === 'ptaf-rr-failed' ?
			msg( 'ptaf-rr-failed', report.errorDetail || '' ) :
			msg( report.errorKey );
		wrap.appendChild( notice.build( doc, { type: 'error', parts: [ errorText ], closeLabel: msg( 'ptaf-close' ) } ) );
		return wrap;
	}

	// state === 'fixed'
	const fixed = report.fixed || [];
	const notFound = report.notFound || [];
	const notes = fixed.filter( ( f ) => f.isNote );
	const parts = [];
	const body = doc.createElement( 'div' );
	if ( fixed.length ) {
		body.appendChild( para( doc, '' ) );
		withLink( msg, 'ptaf-rr-fixed-from', { text: report.source.title, href: report.source.url }, [ report.source.revid ] )
			.forEach( ( p ) => {
				body.lastChild.appendChild( notice.toNode( doc, p ) );
			} );
		const list = doc.createElement( 'ul' );
		list.className = 'ptaf-rr-list';
		fixed.forEach( ( f ) => {
			const li = doc.createElement( 'li' );
			const code = doc.createElement( 'code' );
			code.textContent = ( f.group ? f.group + ': ' : '' ) + f.name;
			li.appendChild( code );
			const preview = f.body.replace( /\s+/g, ' ' ).trim();
			li.appendChild( doc.createTextNode( ' — ' + ( preview.length > 80 ? preview.slice( 0, 80 ) + '…' : preview ) ) );
			list.appendChild( li );
		} );
		body.appendChild( list );
	}
	if ( notFound.length ) {
		body.appendChild( para( doc, msg( 'ptaf-rr-not-found', notFound.length, names( notFound ) ) ) );
	}
	if ( notes.length ) {
		body.appendChild( para( doc, msg( 'ptaf-rr-notes', notes.length, names( notes ) ) ) );
	}
	( report.templates || [] ).forEach( ( t ) => {
		if ( t.status === 'missing' ) {
			body.appendChild( para( doc, msg( 'ptaf-rr-template-missing', t.template ) ) );
		} else if ( t.status === 'legacy' ) {
			body.appendChild( para( doc, msg( 'ptaf-rr-template-legacy', t.template, t.params.join( ', ' ) ) ) );
		}
	} );
	if ( report.templatesUnchecked ) {
		body.appendChild( para( doc, msg( 'ptaf-rr-templates-unchecked' ) ) );
	}
	parts.push( body );

	const hasWarnings = notFound.length || notes.length || report.templatesUnchecked ||
		( report.templates || [] ).some( ( t ) => t.status !== 'ok' );
	const box = notice.build( doc, {
		type: fixed.length ? ( hasWarnings ? 'warning' : 'success' ) : 'warning',
		title: fixed.length ? msg( 'ptaf-rr-fixed-title', fixed.length ) : null,
		parts: parts
	} );
	wrap.appendChild( box );

	if ( fixed.length ) {
		const actions = doc.createElement( 'div' );
		actions.className = 'ptaf-rr-actions';
		actions.appendChild( button( doc, msg( 'ptaf-rr-show-changes' ), () => {
			if ( handlers.onShowChanges ) {
				handlers.onShowChanges();
			}
		}, true ) );
		actions.appendChild( button( doc, msg( 'ptaf-rr-undo' ), () => {
			if ( handlers.onUndo ) {
				handlers.onUndo();
			}
		} ) );
		wrap.appendChild( actions );
	}
	return wrap;
}

/**
 * @param {Array} refs [{ name, group }]
 * @return {string}
 */
function names( refs ) {
	return refs.map( ( r ) => ( r.group ? r.group + ': ' : '' ) + r.name ).join( ', ' );
}

module.exports = { renderReport: renderReport, withLink: withLink };

	},
	'./ptaf-i18n.js': function ( module, exports, require ) {
/**
 * Message loader shared by the Proven Tools gadgets.
 *
 * Messages are banana-format JSON (i18n/<lang>.json). Each gadget bundles only its own keys,
 * for every language, as { en: {...}, ha: {...}, ... }. Hausa, Igbo and Yoruba have no fallback
 * language in MediaWiki (they fall straight back to English), so English must always be present.
 */
'use strict';

/**
 * Pick the text of each key in the user's language, falling back to English.
 *
 * @param {Object.<string, Object.<string, string>>} catalogs Messages per language code
 * @param {string} lang User language code, e.g. 'ha'
 * @param {string[]} keys Message keys this gadget uses
 * @return {Object.<string, string>} key -> text
 * @throws {Error} If a key has no English text (a build error, never shown as a blank to users)
 */
function pick( catalogs, lang, keys ) {
	const en = catalogs.en || {};
	const mine = catalogs[ lang ] || {};
	const out = {};
	keys.forEach( ( key ) => {
		if ( typeof mine[ key ] === 'string' && mine[ key ] !== '' ) {
			out[ key ] = mine[ key ];
		} else if ( typeof en[ key ] === 'string' ) {
			out[ key ] = en[ key ];
		} else {
			throw new Error( 'Missing English message: ' + key );
		}
	} );
	return out;
}

/**
 * Register the gadget's messages with mw.messages in the user's language.
 *
 * @param {Object} mw The mediaWiki object (or a stand-in in tests)
 * @param {Object.<string, Object.<string, string>>} catalogs
 * @param {string} [lang] Defaults to wgUserLanguage
 * @return {Object.<string, string>} The messages that were set
 */
function setup( mw, catalogs, lang ) {
	const keys = Object.keys( catalogs.en || {} ).filter( ( k ) => k !== '@metadata' );
	const chosen = pick( catalogs, lang || mw.config.get( 'wgUserLanguage' ), keys );
	mw.messages.set( chosen );
	return chosen;
}

module.exports = { pick: pick, setup: setup };

	},
	'./ptaf-notice.js': function ( module, exports, require ) {
/**
 * One look for every message the Proven Tools gadgets show, using Codex's CSS-only
 * "message" component (classes from the `codex-styles` module on wiki).
 *
 * Text is always set with textContent; links are built as elements. Never innerHTML with
 * variable text, so wikitext or titles from another wiki can't inject markup.
 */
'use strict';

const ICON_CLASS = {
	notice: 'cdx-message--notice',
	warning: 'cdx-message--warning',
	error: 'cdx-message--error',
	success: 'cdx-message--success'
};

/**
 * Build a message box.
 *
 * @param {Document} doc
 * @param {Object} opts
 * @param {'notice'|'warning'|'error'|'success'} opts.type
 * @param {string} [opts.title] Bold first line
 * @param {Array.<string|{text: string, href: string}|Node>} opts.parts Text, links or nodes
 * @param {string} [opts.closeLabel] If given, adds a close button with this accessible name
 * @param {string} [opts.id] Optional element id
 * @return {HTMLElement}
 */
function build( doc, opts ) {
	if ( !ICON_CLASS[ opts.type ] ) {
		throw new Error( 'Unknown notice type: ' + opts.type );
	}
	const box = doc.createElement( 'div' );
	box.className = 'cdx-message cdx-message--block ' + ICON_CLASS[ opts.type ] + ' ptaf-notice';
	if ( opts.id ) {
		box.id = opts.id;
	}
	if ( opts.type === 'error' ) {
		box.setAttribute( 'role', 'alert' );
	} else {
		box.setAttribute( 'role', 'status' );
		box.setAttribute( 'aria-live', 'polite' );
	}
	const icon = doc.createElement( 'span' );
	icon.className = 'cdx-message__icon';
	box.appendChild( icon );

	const content = doc.createElement( 'div' );
	content.className = 'cdx-message__content';
	if ( opts.title ) {
		const strong = doc.createElement( 'strong' );
		strong.textContent = opts.title;
		content.appendChild( strong );
		content.appendChild( doc.createTextNode( ' ' ) );
	}
	( opts.parts || [] ).forEach( ( part ) => {
		content.appendChild( toNode( doc, part ) );
	} );
	box.appendChild( content );

	if ( opts.closeLabel ) {
		const close = doc.createElement( 'button' );
		close.type = 'button';
		close.className = 'cdx-button cdx-button--weight-quiet cdx-button--icon-only ptaf-notice__close';
		close.setAttribute( 'aria-label', opts.closeLabel );
		close.textContent = '×';
		close.addEventListener( 'click', () => {
			const previous = box.ptafPreviousFocus;
			if ( box.parentNode ) {
				box.parentNode.removeChild( box );
			}
			if ( previous && typeof previous.focus === 'function' ) {
				previous.focus();
			}
		} );
		box.appendChild( close );
		box.ptafPreviousFocus = doc.activeElement;
	}
	return box;
}

/**
 * @param {Document} doc
 * @param {string|{text: string, href: string}|Node} part
 * @return {Node}
 */
function toNode( doc, part ) {
	if ( typeof part === 'string' ) {
		return doc.createTextNode( part );
	}
	if ( part && typeof part.href === 'string' ) {
		const a = doc.createElement( 'a' );
		a.href = part.href;
		a.textContent = part.text;
		return a;
	}
	if ( part && typeof part.nodeType === 'number' ) {
		return part;
	}
	throw new Error( 'Unsupported notice part' );
}

module.exports = { build: build, toNode: toNode };

	},
	'./ptaf-mask.js': function ( module, exports, require ) {
/**
 * Hide the parts of wikitext that must never be changed or counted, by replacing them with
 * spaces of the same length (so positions in the masked text match the real text).
 */
'use strict';

// Regions MediaWiki does not parse as wikitext.
const NON_WIKITEXT = [
	/<!--[\s\S]*?(?:-->|$)/g,
	/<nowiki\b[^>]*?\/>/gi,
	/<nowiki\b[^>]*>[\s\S]*?(?:<\/nowiki\s*>|$)/gi,
	/<pre\b[^>]*>[\s\S]*?(?:<\/pre\s*>|$)/gi,
	/<syntaxhighlight\b[^>]*>[\s\S]*?(?:<\/syntaxhighlight\s*>|$)/gi,
	/<source\b[^>]*>[\s\S]*?(?:<\/source\s*>|$)/gi,
	/<math\b[^>]*>[\s\S]*?(?:<\/math\s*>|$)/gi
];

// Places where a word is part of a name, address or setting, not running text.
const NOT_PROSE = [
	/https?:\/\/[^\s\]|}<]+/gi, // URLs
	/<[a-z][^>]*>/gi, // HTML/extension tag attributes, e.g. <ref name="kasar">
	/\[\[[^\]|]*(?=\||\]\])/g, // link targets: [[Target|label]] keeps only the label
	/\{\{\s*[^{}|]*/g, // template names
	/\|\s*[^=|{}[\]\n]*=/g // template parameter names: |title=
];

function blank( m ) {
	return m.replace( /[^\n]/g, ' ' );
}

/**
 * @param {string} text
 * @return {string} Same length, non-wikitext regions replaced by spaces
 */
function maskNonWikitext( text ) {
	let out = text;
	NON_WIKITEXT.forEach( ( re ) => {
		out = out.replace( re, blank );
	} );
	return out;
}

/**
 * @param {string} text
 * @return {string} Same length; only running text (prose and link labels) is left visible
 */
function maskNonProse( text ) {
	let out = maskNonWikitext( text );
	NOT_PROSE.forEach( ( re ) => {
		out = out.replace( re, blank );
	} );
	return out;
}

module.exports = { maskNonWikitext, maskNonProse };

	},
	'./refrescue-messages.json': function ( module ) {
		module.exports = {"en":{"ptaf-close":"Close","ptaf-rr-button":"Find missing references","ptaf-rr-failed":"Reference Rescue stopped because of an unexpected problem: $1. Nothing was changed.","ptaf-rr-fixed-from":"They come from the article this page was translated from: $1 (revision $2). Check them with “Show changes”, then publish if they are right.","ptaf-rr-fixed-title":"$1 {{PLURAL:$1|reference was|references were}} copied.","ptaf-rr-link":"Fix missing references","ptaf-rr-link-tooltip":"Copy missing references from the article this page was translated from","ptaf-rr-name":"Reference Rescue","ptaf-rr-network":"Couldn't reach the source article. Check your connection and try again. Nothing was changed.","ptaf-rr-no-cx":"This page wasn't made with Content Translation, so Reference Rescue can't find its source. Nothing was changed.","ptaf-rr-none":"No missing references found on this page. Nothing was changed.","ptaf-rr-not-found":"$1 {{PLURAL:$1|reference was|references were}} not found in the source and {{PLURAL:$1|is|are}} still missing: $2","ptaf-rr-notes":"{{PLURAL:$1|This reference is|These references are}} a note in another language, not a citation. Translate {{PLURAL:$1|it|them}} before publishing: $2","ptaf-rr-show-changes":"Show changes","ptaf-rr-source-gone":"The source revision is no longer available. Nothing was changed.","ptaf-rr-stale":"The text changed while Reference Rescue was looking up references. Your newer edits were protected. Run Reference Rescue again.","ptaf-rr-summary":"Reference Rescue: copied $1 missing {{PLURAL:$1|reference|references}} from [[:$2:Special:Redirect/revision/$3|$4]]","ptaf-rr-template-legacy":"Template $1 on this wiki is an older version and ignores these fields: $2","ptaf-rr-template-missing":"Template $1 does not exist on this wiki, so the copied reference may show as a red link.","ptaf-rr-templates-unchecked":"Templates could not be checked. Look at the preview before publishing.","ptaf-rr-undo":"Undo","ptaf-rr-undone":"The text is back as it was.","ptaf-rr-ve-notice":"Reference Rescue works in the source editor. Open this page in the source editor to copy the missing references.","ptaf-rr-ve-switch":"Open in source editor","ptaf-rr-view-notice":"This page has references with no text. Reference Rescue can copy them from the article it was translated from, and you check the result before publishing.","ptaf-rr-working":"Looking for missing references…"}};
	}
	};
	var cache = {};
	function req( name ) {
		if ( !cache[ name ] ) {
			if ( !modules[ name ] ) {
				throw new Error( 'Module not found: ' + name );
			}
			cache[ name ] = { exports: {} };
			modules[ name ]( cache[ name ], cache[ name ].exports, req );
		}
		return cache[ name ].exports;
	}
	mw.loader.using( ["mediawiki.api","mediawiki.ForeignApi","mediawiki.util","jquery.textSelection","codex-styles"] ).then( function () {
		req( './refrescue.js' );
	} );
}() );
