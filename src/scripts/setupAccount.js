export async function setupAccount(client) {
  const feedback = document.querySelector('#feedback');
  const recovery = document.querySelector('#recovery');
  const credentials = document.querySelector('#credentials');
  const address = document.querySelector('#address');
  const redirect = location.origin + location.pathname;
  const show = message => { feedback.textContent = message; };
  if (!client) return show('Account setup is temporarily unavailable.');

  function handle(form, action) {
    form.addEventListener('submit', async event => {
      event.preventDefault();
      const button = form.querySelector('button');
      button.disabled = true;
      try {
        await action(new FormData(form));
      } catch {
        show('Connection failed. Please try again.');
      } finally {
        button.disabled = false;
      }
    });
  }

  const {data:{user}} = await client.auth.getUser();
  if (!user) {
    recovery.hidden = false;
    show('Enter your existing account email to receive a password setup link.');
    handle(recovery, async values => {
      const {error} = await client.auth.resetPasswordForEmail(values.get('email').trim(), {redirectTo:redirect});
      if (error) return show(error.message);
      recovery.hidden = true;
      show('Check your inbox and spam folder. Open the latest password reset link, then return here to set your password.');
    });
    return;
  }

  document.querySelector('#identity').textContent = 'Signed in as ' + user.email;
  address.elements.namedItem('email').value = user.email;
  credentials.hidden = false;
  address.hidden = false;
  show('Choose a password with at least 12 characters. Changing your login email is optional.');
  client.auth.onAuthStateChange((event,session) => {
    if (event === 'SIGNED_OUT' || (session && session.user.id !== user.id)) location.replace(redirect);
  });
  handle(credentials, async values => {
    const password = values.get('password');
    if (password !== values.get('confirmation')) return show('The passwords must match.');
    const {error} = await client.auth.updateUser({password});
    if (error) return show(error.message);
    credentials.reset();
    credentials.hidden = true;
    show('Password saved. You can open the portal now or update your login email below.');
  });
  handle(address, async values => {
    const email = values.get('email').trim();
    if (email.toLowerCase() === user.email.toLowerCase()) return show('This is your current email.');
    const {error} = await client.auth.updateUser({email}, {emailRedirectTo:redirect});
    if (error) return show(error.message);
    address.hidden = true;
    show('Check your original and new inboxes for confirmation links. Follow the instructions in each email.');
  });
}
