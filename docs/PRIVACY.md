# Privacy

CirclePin is a client for a server that you, or someone you trust, runs. The app and this project do not collect your data.

**What the app sends, and where.** The app sends your location (with accuracy, speed, direction of travel and battery level), your name,
profile photo and the places and trips derived from them to the server address you entered. Nothing is sent to the
CirclePin developers or to any third party, and there is no analytics or advertising code in the app.

**Who sees it.** Everyone in your household on that server can see everyone's current location, history and trips. The
person who runs the server can read the database. Choose a server you trust, and tell your family who runs it.

**Control.** You can pause sharing at any time from the Me tab; everyone can see that you paused. The app always shows
when your location is being shared. An administrator can remove a member, which deletes their devices, positions and
events. Location history is deleted after the number of days the household sets (7 by default); trips are kept until
the household sets a limit.

**Notifications.** If push is enabled on the server, a relay forwards an opaque notification through Apple or Google.
It contains no names, places or coordinates.

**Maps.** The Android and web apps load map tiles from the style your server is configured with (OpenFreeMap by
default), which sees the tile requests (the map area you look at) and your IP address. The iOS app uses Apple Maps.

Questions: open an issue at https://github.com/nprail/locate.
