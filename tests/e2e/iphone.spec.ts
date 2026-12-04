import { test, expect, devices } from '@playwright/test';
import { nativeTransport } from './support/native-transport';

// Chromium iPhone-size UI/IPC checks, not an Apple SDK or physical microphone test.
test.use({viewport:{width:393,height:852},userAgent:devices['iPhone 15'].userAgent,isMobile:true,hasTouch:true,deviceScaleFactor:1});
const nav=(page:import('@playwright/test').Page)=>page.getByRole('navigation',{name:'iPhone navigation'});
async function shot(page:import('@playwright/test').Page,name:string){
  await expect(page.locator('.boot-screen')).toHaveCount(0);
  await expect(page.locator('html')).not.toHaveAttribute('data-view-transition','true');
  await page.screenshot({path:`output/${name}.png`,animations:'disabled'});
}
async function fits(page:import('@playwright/test').Page){
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
  const box=await nav(page).boundingBox();expect(box).not.toBeNull();expect(box!.y+box!.height).toBeLessThanOrEqual(page.viewportSize()!.height);
}
test('iPhone home, saved note and dark appearance',async({page})=>{
  await page.goto('/?demo=home');await expect(nav(page)).toBeVisible();await fits(page);
  for(const name of ['Record meeting','Take notes'])expect((await page.getByRole('button',{name,exact:true}).boundingBox())!.height).toBeGreaterThanOrEqual(44);
  await shot(page,'iphone-home');
  await page.getByRole('button',{name:'Take notes',exact:true}).click();
  await page.getByRole('textbox',{name:'Meeting title',exact:true}).fill('Notes on the go');
  await page.getByRole('textbox',{name:'Meeting notes editor',exact:true}).fill('Follow up with the design team tomorrow.');
  await shot(page,'iphone-note');
  await nav(page).getByRole('button',{name:'Meetings',exact:true}).click();
  await page.getByRole('button',{name:'Open Notes on the go',exact:true}).click();
  await expect(page.getByRole('textbox',{name:'Meeting notes editor',exact:true})).toContainText('design team tomorrow');
  await nav(page).getByRole('button',{name:'Meetings',exact:true}).click();
  await page.getByRole('button',{name:'Switch to dark theme',exact:true}).click();
  await expect(page.locator('html')).toHaveAttribute('data-theme','dark');await fits(page);
  await shot(page,'iphone-home-dark');
});
test('iPhone knowledge, settings and detached question launcher',async({page})=>{
  await page.goto('/?demo=home');await nav(page).getByRole('button',{name:'Knowledge',exact:true}).click();
  await expect(page.getByRole('heading',{name:'Knowledge',exact:true})).toBeVisible();await fits(page);
  await shot(page,'iphone-knowledge');
  await nav(page).getByRole('button',{name:'Settings',exact:true}).click();
  await expect(page.getByRole('dialog',{name:'Settings',exact:true})).toBeVisible();
  await shot(page,'iphone-settings');
  await page.getByRole('button',{name:'Close dialog',exact:true}).click();
  await nav(page).getByRole('button',{name:'Meetings',exact:true}).click();
  await page.locator('.capture-presence').getByRole('button',{name:'Open meeting navigator'}).click();
  await expect(page.getByRole('textbox',{name:'Your question',exact:true})).toBeFocused();
  await page.getByRole('textbox',{name:'Your question',exact:true}).fill('What was the next step?');
  await shot(page,'iphone-launcher');
  await expect(page.locator('.modal-backdrop-clear')).toHaveCSS('backdrop-filter','none');
  await page.getByRole('button',{name:'Continue in meeting',exact:true}).click();
  await expect(page.getByRole('complementary',{name:'Buddy assistant'})).toBeVisible();
  await page.getByRole('button',{name:'Hide assistant',exact:true}).click();await fits(page);
});
test('iPhone IPC permission, microphone-only recording and foreground reconciliation',async({page})=>{
  await nativeTransport(page);
  await page.addInitScript(()=>{window.engineMock.platform='ios';window.engineMock.installed=true;window.engineMock.audioPermissions={microphone:'not-determined',system:'required'};});
  await page.goto('/?demo=home');await shot(page,'iphone-home-native');await page.getByRole('button',{name:'Take notes',exact:true}).click();
  await page.getByRole('textbox',{name:'Meeting notes editor',exact:true}).fill('Keep my typed note.');
  await page.getByRole('button',{name:'Record in this note',exact:true}).click();
  const studio=page.getByRole('region',{name:'Microphone recording studio'});await expect(studio).toBeVisible();
  expect(await page.evaluate(()=>window.engineMock.calls.includes('engine_request_audio_permission'))).toBe(true);
  expect(await page.evaluate(()=>window.engineMock.lastStart)).toMatchObject({microphone:true,systemAudio:false});
  await page.evaluate(()=>window.engineMock.push('The next review is on Friday.',8));
  await expect(studio.locator('.live-excerpt-text')).toContainText('Friday');
  await fits(page);
  await shot(page,'iphone-recording');
  // Simulate a missed webview event while the native journal advances.
  await page.evaluate(()=>{const s=window.engineMock.session!;s.duration=14;s.segments.push({id:crypto.randomUUID(),start:9,end:14,text:'Saved while the webview was suspended.',channel:'microphone',final:true});window.dispatchEvent(new PageTransitionEvent('pageshow'));});
  await page.getByRole('button',{name:'Finish',exact:true}).click();
  await expect(page.locator('.meeting-status')).toContainText('Note saved');
  await expect(page.getByRole('textbox',{name:'Meeting notes editor',exact:true})).toContainText('Keep my typed note.');
  await page.getByRole('tab',{name:/Transcript/}).click();
  await expect(page.locator('.transcript')).toContainText('Saved while the webview was suspended.');
  await page.getByRole('button',{name:'Export meeting',exact:true}).click();
  await page.getByRole('button',{name:/Markdown/}).click();
  await expect.poll(()=>page.evaluate(()=>window.engineMock.calls.includes('share_iphone_document'))).toBe(true);
});

test('iPhone landscape and reduced motion retain touch navigation',async({page})=>{
  await page.setViewportSize({width:852,height:393});await page.emulateMedia({reducedMotion:'reduce'});
  await page.goto('/?demo=home');await expect(nav(page)).toBeVisible();await fits(page);
  await nav(page).getByRole('button',{name:'Knowledge',exact:true}).click();
  await expect(page.getByRole('heading',{name:'Knowledge',exact:true})).toBeVisible();await fits(page);
  await nav(page).getByRole('button',{name:'Settings',exact:true}).click();
  const dialog=page.getByRole('dialog',{name:'Settings',exact:true});await expect(dialog).toBeVisible();
  expect(await dialog.evaluate(el=>el.scrollWidth<=el.clientWidth)).toBe(true);
});

test('denied iPhone permission never prepares a model or starts capture',async({page})=>{
  await nativeTransport(page);
  await page.addInitScript(()=>{window.engineMock.platform='ios';window.engineMock.audioPermissions={microphone:'denied',system:'required'};});
  await page.goto('/?demo=home');await page.getByRole('button',{name:'Take notes',exact:true}).click();
  await page.getByRole('button',{name:'Record in this note',exact:true}).click();
  await expect(page.getByRole('alert')).toContainText('microphone access');
  expect(await page.evaluate(()=>window.engineMock.calls.some(c=>['engine_start','engine_prepare_model'].includes(c)))).toBe(false);
  await expect(page.getByRole('region',{name:'Microphone recording studio'})).toHaveCount(0);
});

test('phone launcher stays above the simulated software keyboard',async({page})=>{
  await page.goto('/?demo=home');await page.getByRole('button',{name:'Open meeting navigator',exact:true}).click();
  await page.getByRole('textbox',{name:'Your question',exact:true}).fill('What should I follow up?');
  await page.evaluate(()=>{const viewport=window.visualViewport!;Object.defineProperty(viewport,'height',{value:440,configurable:true});viewport.dispatchEvent(new Event('resize'));});
  await expect(page.locator('html')).toHaveAttribute('data-keyboard','true');await expect(nav(page)).toBeHidden();
  await expect.poll(async()=>{const input=await page.locator('.navigator-composer').boundingBox();return input!.y+input!.height;}).toBeLessThanOrEqual(440);
});

test('phone capture card respects consent and can return to a paused recording',async({page})=>{
  await nativeTransport(page);
  await page.addInitScript(()=>{window.engineMock.platform='ios';window.engineMock.installed=true;});
  await page.goto('/?demo=home');
  await expect(page.getByRole('heading',{name:'Recent meetings'})).toBeVisible();
  await page.getByRole('button',{name:'Record meeting',exact:true}).click();
  const dialog=page.getByRole('dialog',{name:'New meeting'});
  const start=dialog.getByRole('button',{name:'Start recording',exact:true});
  await expect(start).toBeDisabled();
  await dialog.getByLabel('Meeting title').fill('Community planning');
  await dialog.getByRole('checkbox',{name:/I have informed participants/}).check();
  await start.click();
  const studio=page.getByRole('region',{name:'Microphone recording studio'});
  await expect(studio).toBeVisible();
  await expect(studio.locator('.recording-signal-wrap')).toBeVisible();
  await studio.getByRole('button',{name:'Pause meeting'}).click();
  await expect(studio.getByRole('status').first()).toContainText('Paused');
  await nav(page).getByRole('button',{name:'Meetings',exact:true}).click();
  await expect(page.getByRole('button',{name:'Record meeting',exact:true})).toBeDisabled();
  await page.getByRole('button',{name:/Paused.*Community planning.*Return to meeting/}).click();
  await studio.getByRole('button',{name:'Resume meeting'}).click();
  await studio.getByRole('button',{name:'Finish',exact:true}).click();
  await expect(studio).toHaveCount(0);
  await expect(page.getByRole('textbox',{name:'Meeting title',exact:true})).toHaveValue('Community planning');
});

test('phone Ask sheet changes meeting context without sending the question',async({page})=>{
  await page.goto('/?demo=home');
  await page.getByRole('button',{name:'Open meeting navigator',exact:true}).click();
  const navigator=page.getByRole('dialog',{name:'Meeting navigator'});
  const selected=await navigator.locator('.phone-context-row strong').innerText();
  await navigator.getByRole('button',{name:'Change',exact:true}).click();
  const choices=navigator.getByRole('group',{name:'Select a meeting'});
  const alternate=choices.locator('button[aria-pressed=false]').first();
  const title=await alternate.locator('span').evaluate(span=>span.firstChild?.textContent);
  expect(title).toBeTruthy();expect(title).not.toBe(selected);
  await alternate.click();
  await expect(choices).toBeHidden();
  await expect(navigator.locator('.phone-context-row strong')).toHaveText(title!);
  await navigator.getByRole('textbox',{name:'Your question'}).fill('What did we decide?');
  await navigator.getByRole('button',{name:'Continue in meeting'}).click();
  await expect(page.getByRole('textbox',{name:'Meeting title',exact:true})).toHaveValue(title!);
  await expect(page.getByRole('textbox',{name:'Ask Buddy',exact:true})).toHaveValue('What did we decide?');
  await expect(page.locator('.chat-message')).toHaveCount(0);
  await shot(page,'iphone-ask-review');
});

test('phone onboarding preview stays readable on the open glass welcome surface',async({page})=>{
  await page.goto('/');
  const welcome=page.getByRole('main',{name:'Welcome to Buddy'});
  await expect(welcome.getByRole('heading',{name:'Stay with the conversation.'})).toHaveCSS('color','rgb(21, 24, 29)');
  await expect(welcome.getByRole('heading',{name:'Q2 growth & priorities'})).toHaveCSS('color','rgb(21, 24, 29)');
  await welcome.getByRole('button',{name:'Set up Buddy',exact:true}).click();
  await expect(welcome.getByRole('heading',{name:'Your meetings. Your call.'})).toHaveCSS('color','rgb(21, 24, 29)');
});


test('glass search filters saved meetings while quick capture and the dock remain separate',async({page})=>{
  await page.goto('/?demo=home');
  await expect(page.locator('.phone-capture-art')).toHaveCount(0);
  const capture=page.getByRole('button',{name:'Record meeting',exact:true});
  await expect(capture).toBeVisible();
  expect((await capture.boundingBox())!.y).toBeLessThan((await nav(page).boundingBox())!.y);
  expect((await capture.boundingBox())!.y).toBeGreaterThan(650);
  const search=page.getByRole('textbox',{name:'Search meetings',exact:true});
  await expect(search).toBeVisible();
  await search.fill('a phrase that is not in this workspace');
  await expect(page.getByRole('heading',{name:'No matching meetings'})).toBeVisible();
  await search.fill('growth');
  await expect(page.getByRole('button',{name:'Open Q2 growth & priorities',exact:true})).toBeVisible();
  await fits(page);
});
