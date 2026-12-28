import { createApp } from 'vue'
import { createPinia } from 'pinia'
import App from './App.vue'
import { router } from './router'
import './ui/tokens.css'
import './style.css'
import './ui/ui.css'
import './stores/theme'

createApp(App).use(createPinia()).use(router).mount('#app')
