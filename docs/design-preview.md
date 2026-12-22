# Full website prototype on the test link

This branch is for an owner trial on mobile-next only. It has no migration and no production rollout. The existing test app remains available at /dashboard/floor.

Only a normal HTML GET to the exact root of floortest-git-mobile-next-maxwelladjavon-5776s-projects.vercel.app in the Vercel preview environment can display the prototype. A query string, app path, server component request, another host or a production environment keeps the original routing. The existing gate runs first.

The JSON snapshot contains the complete 21 December web design export. The response starts on Floor, accepts the prototype's hash links and supplies a fresh script nonce. The sandbox prevents access to the test app's session and storage. No real invitations, uploads, external connections, payments or permission changes. Browser storage and clipboard features may be unavailable in this mode.

Try Floor, Collections, Projects, sharing, Prepare, Send, Sent and the Guide. Confirm that /dashboard/floor still opens the test app. Confirm the exact deployment and the hostname in Vercel before announcing availability. The Desk owns deployment and rollback on mobile-next.

On Floor below 600px, Contacts, Activity, Analytics and How it works appear in a card. From 600px they are in the sidebar, which opens from the menu button until 1024px and stays open at wider widths. The current sidebar destination is marked as the current page. The Member sample omits Analytics on Floor, in the sidebar and in collection menus. Direct Analytics links also return that sample role to Floor. The test app keeps its server authorization.

The editable source and web spec changes are in [the sidebar patch](design-patches/preview-sidebar-22dec.patch). Apply it with `patch -p1` to a copy of the shared design tree at the 21 December baseline, then run `python3 build.py` in `specs/design/web/src` and copy `out/index.html` to `../prototype.html`. The generated HTML must match the decoded `html` field in `src/lib/design-preview.json` byte for byte.
