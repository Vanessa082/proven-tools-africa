/**
 * Reference Rescue (refrescue-glue.js), part of "Proven tools for African Wikipedias".
 * Generated from the repository by scripts/build-wiki.js: do not edit on-wiki, edit src/ and rebuild.
 * Code licence: MIT. Source, tests and docs: see the gadget's documentation page.
 */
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
