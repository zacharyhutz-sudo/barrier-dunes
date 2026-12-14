import { supabase as db } from '../lib/supabaseClient.js';
import { routes } from '../lib/routes.js';

const el = id => document.getElementById(id);
const form = el('invite');
const notice = text => { el('notice').textContent = text; };
let self, busy = false;
const fields = 'user_id,full_name,email,role,active';

async function remote(body) {
  const { data, error } = await db.functions.invoke('board-members', { body });
  if (error) {
    const detail = await error.context?.json?.().catch(() => null);
    throw new Error(detail?.message || 'Board email service unavailable. Check the function deployment.');
  }
  return data;
}

function render(members, accounts) {
  el('count').textContent = members.filter(m => m.active).length + ' active · ' + members.length + ' total';
  el('roster').replaceChildren();
  for (const member of members) {
    const row = el('member').content.firstElementChild.cloneNode(true);
    const find = selector => row.querySelector(selector);
    const mine = member.user_id === self;
    const account = accounts[member.user_id];
    const email = account?.email || member.email;
    const name = member.full_name || email || 'Board member';
    find('h3').textContent = name + (mine ? ' (you)' : '');
    find('[data-email]').textContent = email || '';
    find('strong').textContent = !member.active ? 'Inactive' : account?.pending ? 'Invited' : 'Active';
    find('[data-last]').textContent = 'Last sign-in · ' + (!account ? 'Unavailable' :
      account.last ? new Date(account.last).toLocaleString() : 'Never');
    const select = form.elements.role.cloneNode(true);
    select.setAttribute('aria-label', 'Role for ' + name);
    select.style.width = 'auto';
    select.value = member.role;
    select.disabled = mine;
    select.onchange = () => {
      const role = select.value;
      select.value = member.role;
      if (confirm('Change ' + name + ' to ' + role + '?' + warning(role)))
        update(member, { role });
    };
    find('strong').after(select);
    const toggle = find('[data-toggle]');
    toggle.textContent = member.active ? 'Deactivate' : 'Reactivate';
    toggle.disabled = mine;
    toggle.onclick = () => {
      if (confirm(toggle.textContent + ' ' + name + '?' + (!member.active ? warning(member.role) : '')))
        update(member, { active: !member.active });
    };
    const reset = find('[data-reset]');
    reset.disabled = !member.active || !account?.email;
    reset.onclick = () => {
      if (confirm('Send a password link to ' + email + '?'))
        run(() => remote({ action: 'reset', id: member.user_id }), 'Password email requested for ' + email);
    };
    el('roster').append(row);
  }
}

const warning = role => role === 'president' ? ' Presidents can manage every board account.' : '';

async function load() {
  const { data, error } = await db.from('profiles').select(fields).order('full_name');
  if (error) throw error;
  if (!data.some(m => m.user_id === self && m.active && m.role === 'president')) {
    el('panel').hidden = true;
    throw new Error('Only active presidents can manage board members.');
  }
  let accounts = {};
  try {
    accounts = (await remote({ action: 'list' })).accounts;
    form.querySelector('fieldset').disabled = false;
    el('service').textContent = '';
  } catch (error) {
    form.querySelector('fieldset').disabled = true;
    el('service').textContent = error.message + ' Invitations, password emails and last sign-in times are unavailable.';
  }
  render(data, accounts);
  el('panel').hidden = false;
}

async function run(action, success) {
  if (busy) return;
  busy = true;
  el('panel').inert = true;
  notice('Working…');
  try {
    await action();
    notice(success);
  } catch (error) {
    notice(error.message);
  } finally {
    busy = false;
    el('panel').inert = false;
    el('notice').scrollIntoView({block:'nearest'});
  }
}

function update(member, patch) {
  run(async () => {
    const { error } = await db.from('profiles').update(patch)
      .eq('user_id', member.user_id).eq('role', member.role).eq('active', member.active)
      .select('user_id').single();
    await load();
    if (error) throw new Error('Change could not be saved. Review the refreshed member list.');
  }, 'Board access updated.');
}

form.onsubmit = event => {
  event.preventDefault();
  const body = Object.fromEntries(new FormData(form));
  if (body.role === 'president' && !confirm('Invite ' + body.email + '?' + warning(body.role))) return;
  run(async () => {
    await remote({ action: 'invite', ...body });
    form.reset();
    await load();
  }, 'Invitation sent to ' + body.email);
};

run(async () => {
  if (!db) throw new Error('Supabase is unavailable.');
  const { data } = await db.auth.getUser();
  if (!data.user) return location.replace(routes.adminLogin);
  self = data.user.id;
  await load();
}, '');
