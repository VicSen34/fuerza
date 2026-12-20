# Salve

*Sana Anima, Longa Vita Est* (a healthy mind, a long life). "Salve" was the Roman greeting: "be well".
Formerly **Fuerza**; the repository keeps its old name so installed phones keep working.

A small offline web app (PWA) for strength sessions, running, food and recovery. It started as a planner and log for home strength sessions for a runner. It works with kettlebells, dumbbells, bands, a pull-up tower, a plyo box and a jump rope.
The interface is in Spanish and the exercise names are in English.

**Comida** (v0.6, only for users with `"food": true`): photograph a meal and get a rough estimate of calories, macros
and micronutrients against a target that depends on the day's training. The estimate comes from the Claude API on the
phone (your own API key, stored only on the device; Sonnet 5.5 by default, selectable in ⚙), or later from Claude in a chat
session. Photos are kept 60 days. `"aiDailyMax"` in a user's `food/profile.json` caps the in-app spend per day (USD,
counted per phone); above it, meals stay pending until the next day.

**Garmin** (v0.7): runs, trail, ski and the rest of the watch's activities, synced 3 times a day by the data repo, appear
in Hoy, Semana and Historial (km per week, D+, pace, HR zones), and Comida shows the calories the watch says the day burned.
**Forma** (v0.8): sleep, Body Battery, resting HR, VO2max, training status and load, race predictions against your race
targets, and fitness age, with 90-day trends. Users without a watch don't see any of it. Users with `"foodOnly": true`
only see Comida and Ajustes; with `"selfEdit": true` in their food profile they set their own data (👤 Mis datos)
and the app recomputes their calorie and macro targets.
**Disposición para entrenar** (v1.0): a 0-100 readiness score for watches without Garmin's Training Readiness (e.g.
fénix 6), from overnight HRV and resting HR against your own baseline, sleep, Body Battery and load; plus what Garmin
Connect doesn't show: energy balance (food eaten vs calories burned), weekly km ramp, intensity split, longest run and
a projection of the half-marathon prediction to race day.

Open it in Chrome on Android, then use "Añadir a pantalla de inicio" to install it. Workout logs stay on the device, in IndexedDB.

## Credits

- Exercise data by [RepDB (repdb.co)](https://repdb.co): Spanish descriptions and illustrations, used in-app with attribution.
- Additional illustrations from [Workout Guide](https://github.com/bryllim/workout-guide) by Bryl Lim, based on Everkinetic,
  under [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/). The SVGs had script and link attributes removed.
- The rest of the code and text in this repository is the author's own work.
