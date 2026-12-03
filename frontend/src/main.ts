import { createApp } from 'vue'
import { createRouter,createWebHashHistory } from 'vue-router'
import App from './App.vue'
import AtlasView from './views/AtlasView.vue'
import FireSpreadView from './views/FireSpreadView.vue'
import './style.css'
const router=createRouter({history:createWebHashHistory(),routes:[
 {path:'/',redirect:'/atlas'},
 {path:'/atlas',component:AtlasView},
 {path:'/fire-spread',component:FireSpreadView},
 {path:'/scene/:sceneId',name:'scene',component:()=>import('./views/SceneView.vue')},
 {path:'/:pathMatch(.*)*',redirect:'/atlas'},
]})
createApp(App).use(router).mount('#app')
