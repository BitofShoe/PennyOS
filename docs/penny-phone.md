# Penny on the phone

**Settings, Phone.** Switch it on, point the phone's camera at the code, done. The phone stays paired until it is removed there. Off by default, and nothing is ever open to the internet.

## What a phone can do

Chat, read her answers aloud, look through chats, memory and the shelf, send pictures, undo her file changes, and answer when she asks for permission. Everything about how this PC is set up stays on this PC: models, folders, connected apps, keys, web access, other phones.

A paired phone can let her run commands. Whoever holds it, unlocked, can do that too. A lost phone is removed in the list and is out at once.

She goes on working when the phone is put away. The answer is there when it is opened again, and so is a question that is still open. **Stop** really stops her.

## The lock

- **A second door.** `lib/penny-phone.js` opens its own port (4320, or `PENNY_PHONE_PORT`) only while the switch is on. The app's own port stays closed to everything but this PC.
- **Who gets near it.** Only addresses in this PC's own home network. With Tailscale on the PC, also the user's other Tailscale devices.
- **Pairing.** The code works once, for five minutes, and is gone after ten wrong tries. It sits behind the `#` of the address, so it is not sent with the page request. For it the phone gets a pass in a cookie that scripts cannot read, good for a year and renewed whenever the phone comes by. The PC keeps only a fingerprint of the pass, in `data/penny-phone/phone.json`.
- **Other websites** are kept out by checking the name, the origin and the type of every request.
- **Windows Firewall.** Switching on adds one rule, "PennyOS phone": this program, this port, the local network. Windows asks first. The rule stays when the switch goes off, but then nobody is listening.

It is plain http inside the home network. Someone who can listen in on that Wi-Fi could read along or copy the pass, so it is meant for a home network with a password, not for a café.

## A new address

Routers sometimes give the PC another number. Right after pairing the phone tries the PC's name (`<name>.local`) and moves there when it works, because a name stays. Phones that cannot look up such names stay on the number, and need one new scan if it changes.

## The microphone

Browsers give a page the microphone only over https, so the button is left out on the phone. The microphone key of the phone's own keyboard works.

## Away from home

Tailscale on the PC and the phone, with the same account. Settings, Phone then shows a second address, and the first visit there is paired with a code like at home. No port has to be opened on the router.
