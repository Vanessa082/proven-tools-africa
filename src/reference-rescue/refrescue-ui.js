/**
 * Reference Rescue: what the editor sees. Pure DOM, no MediaWiki calls, so the same code
 * runs in the gadget and in Storybook.
 */
'use strict';

const notice = require( '../shared/ptaf-notice.js' );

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
 * @param {string[]} [report.missingNoteGroups] Reference groups lacking a notes list on the page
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
	const missingNoteGroups = report.missingNoteGroups || [];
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
	missingNoteGroups.forEach( ( group ) => {
		body.appendChild( para( doc, msg( 'ptaf-rr-missing-group', group ) ) );
	} );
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

	const hasWarnings = notFound.length || notes.length || missingNoteGroups.length || report.templatesUnchecked ||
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