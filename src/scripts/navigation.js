const marks={
 Home:'M3 10 12 3l9 7v10H15v-6H9v6H3Z',
 Announcements:'M3 9h6l11-5v16L9 15H3ZM6 15l2 6h3l-2-6M9 9v6',
 Calendar:'M3 6h18v15H3ZM7 3v5m10-5v5M3 11h18M7 15h3m4 0h3',
 Library:'M3 6h7l2 3h9v11H3ZM3 6V4h7l2 2h7v3',
 Requests:'M15 4a6 6 0 0 0-7 7l-5 5a3 3 0 0 0 4 4l6-6a6 6 0 0 0 7-7l-4 4-4-4Z',
 Discussions:'M4 4h16v13H9l-5 4ZM8 9h8M8 13h5',
 Surveys:'M5 4h14v17H5ZM9 3h6v4H9ZM8 13l3 3 5-6',
 'Proxy voting':'M4 12h3m10 0h3l2 9H2l2-9M7 15h10M6 7l6-6 6 6-6 6Z',
 Directory:'M4 20v-2a5 5 0 0 1 5-5h2a5 5 0 0 1 5 5v2M14 7a4 4 0 1 1-8 0 4 4 0 1 1 8 0M17 4q6 3 0 6m1 4q4 1 3 6',
 Account:'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0M15 10a3 3 0 1 1-6 0 3 3 0 1 1 6 0M5 18q7-8 14 0',
 Notifications:'M5 16v-6a7 7 0 0 1 14 0v6l2 2H3ZM10 21h4',
 Properties:'M4 21V3h11v18M8 7h3M8 11h3M8 15h3M15 9h5v12H2',
 Reports:'M4 3v17h17M9 16v-5m5 5V6m5 10V9',
 Invitations:'M14 7a4 4 0 1 1-8 0 4 4 0 1 1 8 0M3 20a7 6 0 0 1 13-3M19 10v6m-3-3h6',
 More:'M4 6h16M4 12h16M4 18h16',
 Close:'M5 5l14 14M19 5 5 19',
 Install:'M12 16V3M7 8l5-5 5 5M5 11H3v10h18V11h-2',
 Refresh:'M20 10a8 8 0 1 0-1 7M20 4v6h-6',
 Exit:'M11 3H4v18h7M9 12h12m-5-5 5 5-5 5',
 File:'M5 3h9l5 5v13H5ZM14 3v6h5M9 13h6m-6 4h4'
};
const glyph=key=>`<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${marks[key]||marks.File}"/></svg>`;
export function navigation({tabs,tools,page,labels,unread,home,brand,role}){
  const dock=['Home','Calendar','Discussions','Requests','Announcements','Library'].filter(t=>tabs.includes(t)||tools.includes(t)).slice(0,tabs.includes('Discussions')||tools.includes('Discussions')?4:3);
  const link=(t,compact=false)=>`<button data-do="page" data-value="${t}" aria-current="${t===page?'page':'false'}">${glyph(t==='My properties'?'Properties':t)}<span>${(compact===true&&{Home:'Home',Calendar:'Events',Discussions:'Discuss',Requests:'Requests'}[t])||labels[t]||t}</span></button>`;
  const group=(label,items)=>items.length?`<section><small>${label}</small>${items.map(link).join('')}</section>`:'';
  const personal=['My properties','Account','Directory'];
  const groups=`${group('Community',tabs.filter(t=>!personal.includes(t)))}${group('Personal',tabs.filter(t=>personal.includes(t)))}${group('Board tools',tools)}`;
  const logo=`<a class="brand" href="${home}" aria-label="Barrier Dunes public site"><img src="${brand}" width="36" height="36" alt="">Barrier Dunes</a>`;
  const actions=`<section class="utilities"><a href="${home}">${glyph('Home')}Public site</a><button class="install" data-do="install">${glyph('Install')}Add to home screen</button><button data-do="logout">${glyph('Exit')}Sign out</button></section>`;
  const close=`<button data-do="dismiss" aria-label="Close">${glyph('Close')}</button>`;
  return `<aside class="rail">${logo}<nav aria-label="Portal">${groups}${actions}</nav></aside>
  <header class="bar">${logo}<strong>${role}</strong><div>
    <button data-do="refresh" aria-label="Refresh" title="Refresh">${glyph('Refresh')}</button>
    <button data-do="page" data-value="Notifications" aria-label="Notifications${unread?' ('+unread+')':''}" title="Notifications">${glyph('Notifications')}${unread?`<b>${unread>99?'99+':unread}</b>`:''}</button>
  </div></header>
  <nav class="dock" aria-label="Quick access">${dock.map(t=>link(t,true)).join('')}<button data-do="more" aria-haspopup="dialog" aria-current="${dock.includes(page)?'false':'true'}">${glyph('More')}More</button></nav>
  <dialog id="sections" aria-label="All sections"><div class="line"><strong>${role}</strong>${close}</div><nav aria-label="All portal pages">${groups}${actions}</nav></dialog>
  <dialog id="install-guide" aria-label="Add to home screen"><div class="line"><strong>Add to home screen</strong>${close}</div>
    <p>On iPhone or iPad, open the portal in Safari. Tap Share, then Add to Home Screen and Add.</p>
    <p>In Chrome or Edge, open the browser menu and choose Install app or Add to Home screen when available.</p>
    <p>Connect to the internet to view the latest association records.</p></dialog>`;
}
