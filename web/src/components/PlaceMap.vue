<script setup lang="ts">
// A map to set where an outing is: drag the pin or click the map. Hospitals near it are marked,
// and the way to the chosen one is drawn. The map pictures come from OpenStreetMap.
import { onBeforeUnmount, onMounted, ref, watch } from 'vue'
import L from 'leaflet'
import 'leaflet/dist/leaflet.css'
import type { Hospitals, Spot } from 'shared'

type Hospital = Hospitals['hospitals'][number]
const props = defineProps<{ pin: Spot | null; hospitals: Hospital[]; chosen: string; line: [number, number][] }>()
const emit = defineEmits<{ pin: [spot: Spot]; choose: [hospital: Hospital] }>()

const el = ref<HTMLElement | null>(null)
let map: L.Map | undefined
let marker: L.Marker | undefined
let road: L.Polyline | undefined
const marks = L.layerGroup()
const icon = (cls: string, text: string) => L.divIcon({ className: '', html: `<span class="map-mark ${cls}">${text}</span>`, iconSize: [28, 28], iconAnchor: [14, 14] })
const round = (n: number) => Math.round(n * 1e5) / 1e5

function drawPin() {
  if (!map || !props.pin) return
  const at: L.LatLngExpression = [props.pin.lat, props.pin.lon]
  if (marker) return void marker.setLatLng(at)
  marker = L.marker(at, { draggable: true, icon: icon('pin', '●'), title: 'The outing: drag to move', keyboard: true, zIndexOffset: 1000 }).addTo(map)
  marker.on('dragend', () => {
    const p = marker!.getLatLng()
    emit('pin', { lat: round(p.lat), lon: round(p.lng) })
  })
}
function drawHospitals() {
  marks.clearLayers()
  for (const h of props.hospitals)
    L.marker([h.lat, h.lon], { icon: icon(h.name === props.chosen ? 'hospital chosen' : 'hospital', 'H'), title: h.name }).on('click', () => emit('choose', h)).addTo(marks)
}
function drawRoad() {
  road?.remove()
  road = undefined
  if (map && props.line.length > 1) road = L.polyline(props.line, { color: '#1d4ed8', weight: 5, opacity: 0.75 }).addTo(map)
}
/** Everything that matters in view: the pin, the road, and otherwise the nearest hospitals. */
function frame() {
  if (!map || !props.pin) return
  const pts: L.LatLngExpression[] = [[props.pin.lat, props.pin.lon]]
  if (props.line.length > 1) pts.push(...props.line)
  else pts.push(...props.hospitals.slice(0, 2).map((h): L.LatLngExpression => [h.lat, h.lon]))
  if (pts.length > 1) map.fitBounds(L.latLngBounds(pts), { padding: [30, 30], maxZoom: 15 })
  else map.setView(pts[0]!, 13)
}

onMounted(() => {
  // Without a pin yet: southern Ontario, to click on.
  map = L.map(el.value!, { scrollWheelZoom: false }).setView(props.pin ? [props.pin.lat, props.pin.lon] : [44.2, -79.5], props.pin ? 13 : 7)
  // OpenStreetMap's servers refuse a page that does not say which site it is: the map pictures alone carry the site's address, nothing else does.
  L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, referrerPolicy: 'origin', attribution: '© <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a>' }).addTo(map)
  marks.addTo(map)
  map.on('click', (e) => emit('pin', { lat: round(e.latlng.lat), lon: round(e.latlng.lng) }))
  drawPin()
  drawHospitals()
  drawRoad()
  frame()
})
onBeforeUnmount(() => map?.remove())
watch(() => props.pin, drawPin)
watch(() => [props.hospitals, props.chosen], () => { drawHospitals(); if (props.line.length < 2) frame() })
watch(() => props.line, () => { drawRoad(); frame() })
</script>

<template>
  <div ref="el" class="place-map" role="application" aria-label="Map: click or drag the pin to where the outing is"></div>
</template>

<style>
.place-map { height: 340px; border: 1px solid var(--line); border-radius: 10px; margin: 8px 0; z-index: 0; }
.map-mark { display: grid; place-items: center; width: 28px; height: 28px; border-radius: 50%; font: 700 14px/1 system-ui, sans-serif; color: #fff; border: 2px solid #fff; box-shadow: 0 1px 4px rgb(0 0 0 / 0.5); }
.map-mark.pin { background: #b42318; cursor: grab; }
.map-mark.hospital { background: #1f7a3d; cursor: pointer; border-radius: 6px; }
.map-mark.hospital.chosen { background: #1d4ed8; outline: 3px solid #1d4ed8; }
</style>
