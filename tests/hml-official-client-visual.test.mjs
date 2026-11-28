import {test} from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {createHash} from 'node:crypto'
const read=p=>readFileSync(new URL('../'+p,import.meta.url),'utf8')
const blob=s=>createHash('sha1').update('blob '+Buffer.byteLength(s)+'\0').update(s).digest('hex')
test('original approved artwork is preserved exactly and entry has one genuine navigation control',()=>{
 const asset=read('src/assets/apoisOfficialWelcomeData.ts')
 const data=asset.match(/data:image\/webp;base64,([A-Za-z0-9+/=]+)/)[1]
 assert.ok([data,data+'\n'].some(x=>blob(x)==='21d24a356910394c590463c808ab8f758ff4cfed'))
 const ui=read('src/components/hml/HmlApprovedWelcome.tsx')
 assert.equal((ui.match(/<button\b/g)||[]).length,1)
 assert.match(ui,/onClick=\{onEnter\}/)
 assert.match(read('src/routes/_public.index.tsx'),/HmlApprovedWelcome onEnter=.*navigate\(\{ to: "\/login"/)
})
test('official native logo and distinct HML version with preserved application identity',()=>{
 const logo=read('android/app/apois-client-official-logo.b64')
 assert.ok([logo,logo.trim()].some(x=>blob(x)==='1234a48286f14d920633e58620586f3ee5369417'))
 const gradle=read('android/app/build.gradle')
 assert.match(gradle,/versionCode 2/)
 assert.match(gradle,/versionName "1.0.11-corridas-hml.2"/)
 assert.match(gradle,/applicationId "com.apois.passageiro"/)
 assert.match(gradle,/applicationIdSuffix "\.hml"/)
 const manifest=read('android/app/src/main/AndroidManifest.xml')
 assert.match(manifest,/android:icon="@drawable\/apois_brand_logo"/)
 assert.match(manifest,/android:allowBackup="false"/)
 assert.match(manifest,/android:usesCleartextTraffic="false"/)
})
test('official home hierarchy and real regional search coexist with fail-closed ride recovery',()=>{
 const home=read('src/features/destination/HmlPassengerRecoveryScreen.tsx')
 for(const s of ['data-apois-reference-home-v2','apois-kit-home-panel','Local de partida','Destino','HmlRegionalMap','HmlRegionalSearch','Geolocation.getCurrentPosition','Solicitar corrida','allowSelection: false, allowCreate: false, allowReturn: false','target !== "apois-navigation-control"'])assert.ok(home.includes(s),s)
 assert.match(home,/<button type="button" disabled[^>]*>Solicitar corrida/)
 assert.doesNotMatch(home,/PassengerMap|\.from\(|\/corrida\//)
})
test('approved login preserves actual tested auth and session refresh',()=>{
 const login=read('src/routes/_public.login.tsx')
 for(const s of ['data-apois-client-login-approved-v1','data-apois-client-login-stable-v2','supabase.auth.signInWithPassword','await refreshSession()','autoComplete="current-password"','to="/recuperar-senha"'])assert.ok(login.includes(s),s)
})
