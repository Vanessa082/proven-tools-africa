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

const { maskNonWikitext } = require( '../shared/ptaf-mask.js' );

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
	const named = { amp: '&', quot: '"', lt: '<', gt: '>', apos: '\'', nbsp: ' ' };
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

function escapeRegex( str ) {
	return String( str ).replace( /[.*+?^${}()|[\]\\]/g, '\\$&' );
}

function hasNotesListForGroup( maskedPageText, group ) {
	const escaped = escapeRegex( group );
	const tagMatch = new RegExp(
		'<references\\b[^>]*\\bgroup\\s*=\\s*["\']?' + escaped + '["\']?',
		'i'
	);
	const tplMatch = new RegExp(
		'\\{\\{\\s*(?:reflist|references|notelist)\\b[^}]*\\|\\s*group\\s*=\\s*["\']?' + escaped + '["\']?',
		'i'
	);
	return tagMatch.test( maskedPageText ) || tplMatch.test( maskedPageText );
}

function findMissingNoteGroups( pageText, notes ) {
	const masked = maskNonWikitext( pageText || '' );
	const groups = new Set();
	for ( const item of notes || [] ) {
		if ( item && item.group ) {
			groups.add( item.group );
		}
	}
	const missing = [];
	for ( const group of groups ) {
		if ( !hasNotesListForGroup( masked, group ) ) {
			missing.push( group );
		}
	}
	return missing.sort();
}

/**
 * Copy definitions of orphaned references from the source wikitext into the page.
 *
 * @param {string} page Wikitext of the page being edited
 * @param {string} source Wikitext of the Content Translation source revision
 * @return {{text: string, orphans: Array, fixed: Array, notFound: Array, notes: Array, missingNoteGroups: string[]}}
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
	const notes = fixed.filter( ( f ) => f.isNote );
	const missingNoteGroups = findMissingNoteGroups( page, notes );
	return {
		text: text,
		orphans: orphans,
		fixed: fixed,
		notFound: notFound,
		notes: notes,
		missingNoteGroups: missingNoteGroups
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