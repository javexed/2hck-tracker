<script setup lang="ts">
// The design system, live: its rules, its tokens, and each component with what it is for and how to write it.
import { ref } from 'vue'
import { UiButton, UiCard, UiCheck, UiDialog, UiEmpty, UiInput, UiMeter, UiNotice, UiPageHeading, UiSegmented, UiSelect, UiStat, UiTabs, UiTag, UiTextarea, ask, toast } from '../ui'
import { useSession } from '../stores/session'

const session = useSession()
const RULES = [
  ['Say it plainly', 'Short everyday words a twelve-year-old reads without help. A button says what it does: "Send", not "Submit".'],
  ['One main thing per page', 'One dark button. Everything else is soft or a link, so the eye knows where to go.'],
  ['Big enough to tap', 'Anything tapped is at least 44 pixels high. Phones first: a page works at 360 pixels wide before it is widened.'],
  ['Show what happened', 'Every change answers: a toast for "Saved", a notice for a problem, a spinner while waiting. Never silence.'],
  ['Ask before what cannot be undone', 'Removing and sending ask first, in the tracker\'s own dialog, with the button named for the action.'],
  ['Hide what does not apply', 'No greyed-out controls and no helper paragraphs. If it is not for this person, it is not on the page.'],
  ['Colour means something', 'Blue is a link, red is a problem, green is done, amber needs a look. A section wears its own colour. Never colour alone: a word or a mark goes with it.'],
  ['Works without sight or a mouse', 'Every control has a label, focus can be seen, and the keyboard reaches everything.'],
]
const COLOURS = [['--bg', 'Page'], ['--card', 'Card'], ['--text', 'Text'], ['--quiet', 'Quiet text'], ['--line', 'Lines'], ['--accent', 'Links'], ['--button', 'Main button'], ['--ok', 'Done'], ['--warn', 'Needs a look'], ['--problem', 'Problem']]
const SPACES = ['--space-1', '--space-2', '--space-3', '--space-4', '--space-5', '--space-6']
const TYPES = [['--text-title', 'Page title'], ['--text-large', 'Card title'], ['--text-body', 'Body'], ['--text-small', 'Small print']]

// What the demos hold.
const name = ref('')
const email = ref('not-an-address')
const kind = ref('camp')
const note = ref('')
const going = ref<'yes' | 'maybe' | 'no'>('yes')
const photo = ref(true)
const dialog = ref(false)
const tab = ref<'papers' | 'gear'>('papers')
const busy = ref(false)
const wait = () => { busy.value = true; setTimeout(() => { busy.value = false; toast('Saved.') }, 1200) }
const remove = async () => { if (await ask({ title: 'Remove the tent?', body: 'It comes off the gear list.', yes: 'Remove', danger: true })) toast('Removed.') }
const parts = [
  ['Buttons', 'buttons'], ['Forms', 'forms'], ['Choices', 'choices'], ['Tags', 'tags'], ['Notices', 'notices'], ['Cards', 'cards'],
  ['Dialogs', 'dialogs'], ['Tabs', 'tabs'], ['Numbers', 'numbers'], ['Empty lists', 'empty'], ['Page heading', 'heading'],
]
</script>

<template>
  <UiPageHeading title="Design system" />
  <p class="quiet">What every page of the tracker is built from, so it all looks and works the same way. The components are in <code>web/src/ui</code>.</p>
  <nav class="design-nav no-print" aria-label="On this page"><a href="#rules">Rules</a><a href="#tokens">Colours and sizes</a><a v-for="[label, id] in parts" :key="id" :href="`#${id}`">{{ label }}</a></nav>

  <section id="rules" aria-label="Rules">
    <h2>Rules</h2>
    <div class="design-rules"><UiCard v-for="[title, text] in RULES" :key="title" :title="title" plain>{{ text }}</UiCard></div>
  </section>

  <section id="tokens" aria-label="Colours and sizes">
    <h2>Colours</h2>
    <p class="quiet small">Light and dark come from the same names: switch the theme in the menu and this page follows.</p>
    <div class="design-swatches"><div v-for="[token, label] in COLOURS" :key="token"><i :style="{ background: `var(${token})` }"></i><strong>{{ label }}</strong><code>{{ token }}</code></div></div>
    <h3>Sections</h3>
    <div class="design-swatches"><div v-for="s in session.sections" :key="s.id" :data-section="s.key"><i style="background: var(--section)"></i><strong>{{ s.name }}</strong><code>data-section="{{ s.key }}"</code></div></div>
    <h2>Space</h2>
    <div class="design-spaces"><div v-for="s in SPACES" :key="s"><i :style="{ width: `var(${s})` }"></i><code>{{ s }}</code></div></div>
    <h2>Type</h2>
    <div v-for="[token, label] in TYPES" :key="token" class="design-type"><span :style="{ fontSize: `var(${token})` }">{{ label }}</span><code>{{ token }}</code></div>
  </section>

  <section id="buttons" class="design-part" aria-label="Buttons">
    <h2>Buttons <code>UiButton</code></h2>
    <p>One <strong>primary</strong> per page. <strong>Soft</strong> for the other things to do, <strong>link</strong> for small ones such as Cancel, <strong>danger</strong> only inside a dialog that asks first.</p>
    <div class="design-demo"><UiButton :busy="busy" @click="wait">Save</UiButton><UiButton variant="soft">Add an item</UiButton><UiButton variant="danger" @click="remove">Remove</UiButton><UiButton variant="link">Cancel</UiButton><UiButton to="/calendar" variant="soft">A link to the calendar</UiButton></div>
    <pre><code>&lt;UiButton :busy="saving" @click="save"&gt;Save&lt;/UiButton&gt;
&lt;UiButton variant="soft" to="/calendar"&gt;Calendar&lt;/UiButton&gt;</code></pre>
  </section>

  <section id="forms" class="design-part" aria-label="Forms">
    <h2>Forms <code>UiInput</code> <code>UiSelect</code> <code>UiTextarea</code> <code>UiCheck</code></h2>
    <p>The label is above the box and always shown. A field is required unless it says <em>optional</em>. What is wrong is said under the box, in words that tell how to fix it.</p>
    <div class="design-demo column">
      <UiInput v-model="name" label="Event name" hint="As families will see it on the calendar." />
      <UiInput v-model="email" label="Email" type="email" error="That is not an email address. It needs an @, like sam@example.com." />
      <UiSelect v-model="kind" label="Kind" :options="[{ value: 'meeting', label: 'Meeting' }, { value: 'camp', label: 'Camp' }, { value: 'hike', label: 'Hike' }]" />
      <UiTextarea v-model="note" label="Notes for Scouters" optional :rows="2" />
      <UiCheck v-model="photo">Photos of this youth may be shared</UiCheck>
    </div>
    <pre><code>&lt;UiInput v-model="f.title" label="Event name" hint="As families will see it." :error="wrong.title" /&gt;
&lt;UiSelect v-model="f.kind" label="Kind" :options="kinds" /&gt;
&lt;UiTextarea v-model="f.notes" label="Notes" optional /&gt;
&lt;UiCheck v-model="f.consent"&gt;Photos may be shared&lt;/UiCheck&gt;</code></pre>
  </section>

  <section id="choices" class="design-part" aria-label="Choices">
    <h2>Choices <code>UiSegmented</code></h2>
    <p>Two to four choices that fit on a line. More than that, or long words: a <code>UiSelect</code>.</p>
    <div class="design-demo"><UiSegmented v-model="going" label="Are you coming?" :options="[{ value: 'yes', label: 'Going' }, { value: 'maybe', label: 'Maybe' }, { value: 'no', label: 'Not going' }]" /><span class="quiet">Picked: {{ going }}</span></div>
    <pre><code>&lt;UiSegmented v-model="view" label="Show as" :options="[{ value: 'month', label: 'Month' }, { value: 'list', label: 'List' }]" /&gt;</code></pre>
  </section>

  <section id="tags" class="design-part" aria-label="Tags">
    <h2>Tags <code>UiTag</code></h2>
    <p>A word or two beside a title. Red is kept for what is late or wrong.</p>
    <div class="design-demo"><UiTag>Tentative</UiTag><UiTag tone="ok">Approved</UiTag><UiTag tone="warn">Waiting</UiTag><UiTag tone="problem">Past due</UiTag><UiTag v-for="s in session.sections.slice(0, 3)" :key="s.id" tone="section" :data-section="s.key">{{ s.name }}</UiTag></div>
    <pre><code>&lt;UiTag tone="problem"&gt;Past due&lt;/UiTag&gt;
&lt;UiTag tone="section" data-section="cubs"&gt;Cubs&lt;/UiTag&gt;</code></pre>
  </section>

  <section id="notices" class="design-part" aria-label="Notices">
    <h2>Notices <code>UiNotice</code> and toasts</h2>
    <p>A notice stays on the page until it is dealt with. A toast is for "it worked" and goes away by itself.</p>
    <div class="design-demo column">
      <UiNotice title="Sending is in test mode">Messages go to the Test centre, not to anyone.</UiNotice>
      <UiNotice tone="ok" title="The form is approved">You can print it for camp.</UiNotice>
      <UiNotice tone="warn" title="Three consent forms are missing"><template #action><UiButton variant="soft">Remind them</UiButton></template>The camp is in nine days.</UiNotice>
      <UiNotice tone="problem" title="The message was not sent">The email service did not answer. Try again in a minute.</UiNotice>
      <div><UiButton variant="soft" @click="toast('Saved: Going.')">Show a toast</UiButton></div>
    </div>
    <pre><code>&lt;UiNotice tone="warn" title="Three consent forms are missing"&gt;The camp is in nine days.&lt;/UiNotice&gt;
toast('Saved.')</code></pre>
  </section>

  <section id="cards" class="design-part" aria-label="Cards">
    <h2>Cards <code>UiCard</code></h2>
    <p>One thing in a list of things. With <code>to</code> the whole card is the link, so it is easy to hit. Inside a section's <code>data-section</code> it wears that colour.</p>
    <div class="design-demo column">
      <UiCard title="Winter skills camp" meta="Fri 22 Jan – Sun 24 Jan · Camp Maplewood" to="/calendar"><UiTag tone="warn">Form not submitted</UiTag></UiCard>
      <div data-section="cubs"><UiCard title="Pack meeting" meta="Tue 7 p.m. · Hall" /></div>
      <UiCard plain>A plain card, for words that are not a task.</UiCard>
    </div>
    <pre><code>&lt;UiCard :title="e.title" :meta="when(e)" :to="`/events/${e.id}`" /&gt;</code></pre>
  </section>

  <section id="dialogs" class="design-part" aria-label="Dialogs">
    <h2>Dialogs <code>ask()</code> <code>UiDialog</code></h2>
    <p><code>ask()</code> before anything that removes or sends. The button is named for what it does, never "OK". <code>UiDialog</code> holds a short form over the page.</p>
    <div class="design-demo"><UiButton variant="soft" @click="remove">Ask before removing</UiButton><UiButton variant="soft" @click="dialog = true">Open a dialog</UiButton></div>
    <UiDialog v-model:open="dialog" title="Add a gear item">
      <UiInput v-model="name" label="What" />
      <template #actions><UiButton variant="link" @click="dialog = false">Cancel</UiButton><UiButton @click="dialog = false">Add</UiButton></template>
    </UiDialog>
    <pre><code>if (await ask({ title: 'Remove the tent?', body: 'It comes off the gear list.', yes: 'Remove', danger: true })) await remove()</code></pre>
  </section>

  <section id="tabs" class="design-part" aria-label="Tabs">
    <h2>Tabs <code>UiTabs</code></h2>
    <p>Parts of one page, when showing them all would be a long scroll. Not for steps in a row.</p>
    <div class="design-demo column">
      <UiTabs v-model="tab" label="Records" :tabs="[{ id: 'papers', label: 'Papers', count: 12 }, { id: 'gear', label: 'Gear', count: 31 }]">
        <template #papers><p>Minutes, statements and plans.</p></template>
        <template #gear><p>Tents, stoves and canoes.</p></template>
      </UiTabs>
    </div>
    <pre><code>&lt;UiTabs v-model="tab" label="Records" :tabs="[{ id: 'papers', label: 'Papers' }, { id: 'gear', label: 'Gear' }]"&gt;
  &lt;template #papers&gt;…&lt;/template&gt;
  &lt;template #gear&gt;…&lt;/template&gt;
&lt;/UiTabs&gt;</code></pre>
  </section>

  <section id="numbers" class="design-part" aria-label="Numbers">
    <h2>Numbers <code>UiStat</code> <code>UiMeter</code></h2>
    <p>A stat is a number worth a glance. A meter shows how far along something is, with the count in words beside it.</p>
    <div class="design-demo column">
      <div class="ui-stats"><UiStat :value="15" label="events" /><UiStat :value="4" label="nights at camp" /><UiStat value="$455" label="owing" /></div>
      <UiMeter label="Camping Skills 4" :done="7" :total="12" />
      <UiMeter label="Trail Skills 2" :done="8" :total="8" />
    </div>
    <pre><code>&lt;div class="ui-stats"&gt;&lt;UiStat :value="15" label="events" /&gt;&lt;/div&gt;
&lt;UiMeter label="Camping Skills 4" :done="7" :total="12" /&gt;</code></pre>
  </section>

  <section id="empty" class="design-part" aria-label="Empty lists">
    <h2>Empty lists <code>UiEmpty</code></h2>
    <p>Never a blank page: say what would be here, and offer the way to add the first one to those who may.</p>
    <div class="design-demo column"><UiEmpty title="No gear on the list yet">Tents, stoves and canoes go here.<template #action><UiButton variant="soft">Add an item</UiButton></template></UiEmpty></div>
    <pre><code>&lt;UiEmpty title="No gear on the list yet"&gt;Tents, stoves and canoes go here.&lt;/UiEmpty&gt;</code></pre>
  </section>

  <section id="heading" class="design-part" aria-label="Page heading">
    <h2>Page heading <code>UiPageHeading</code></h2>
    <p>Every page starts with it: the way back, the page's name, and its actions with the main one last.</p>
    <div class="design-demo column"><UiPageHeading title="Winter skills camp" :back="{ to: '/calendar', label: 'Calendar' }"><UiButton variant="soft">Print</UiButton><UiButton>Edit</UiButton></UiPageHeading></div>
    <pre><code>&lt;UiPageHeading :title="event.title" :back="{ to: '/calendar', label: 'Calendar' }"&gt;
  &lt;UiButton&gt;Edit&lt;/UiButton&gt;
&lt;/UiPageHeading&gt;</code></pre>
  </section>
</template>
