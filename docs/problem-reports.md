# Reporting a problem

**Report this problem** beside an error, and the report buttons under **More**, tell the people who
run the site what went wrong. Nothing is sent until you have seen it and choose to send it.

On a site whose owner takes reports, **Report a problem** shows exactly what would be sent:

* the app's version, the page's path, your browser, language and screen size;
* the last things you did: “opened a map”, “changed the pins”, “opened a file” and “exported”, with
  the kind of file or link and how many pins and media items there were;
* errors the app itself showed you, and what you write yourself.

The map is left out: its title, pins, notes and link, where you are, what you searched for, the
channels you read and any route. The names of files you open are left out too. Passwords, keys,
addresses and telephone numbers are removed. Read the text before you send it, since the app can't
know which ordinary words are private.

The report is encrypted on your device and carried by
[SubEtha](https://subetha.us/docs/problem-reports). Only the site's owner, and people and agents they
gave a key to, can read it. It is deleted after 30 days unless the page says otherwise. You need no
account.

Elsewhere, including a copy whose owner takes no reports, the buttons open a longer form that you can
copy, download or file as a GitHub issue. That form can include the map, if you tick it. A self-contained copy contacts no other server, so it never
sends one.

## For the owner of a copy

Make a topic with `subetha reports init @you/pedway-reports`, then set it in
`src/config.js`:

```js
const PROBLEM_REPORTS = {
  topic: '@you/pedway-reports',
  key: { kty: 'EC', crv: 'P-256', x: '…', y: '…' },   // the public key the command prints
  deployments: ['https://curtcox.github.io/pedway/'],  // your copy's address
};
```

At any other address there is no **Report a problem** button. The
[Fragment Kit guide](https://github.com/curtcox/Tools-for-pages-with-state-in-URL-fragments/blob/v0.12.0/docs/bug-reports.md)
lists the other settings.
