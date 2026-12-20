// Check the standalone assets and the route model without opening a browser or the app.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { runInNewContext, Script } from 'node:vm'

const dist = new URL('../dist/', import.meta.url)
const html = readFileSync(new URL('Manta-workday.html', dist), 'utf8')
const script = html.match(/<script>([\s\S]+?)<\/script>/)[1]
new Script(script)
const assets = JSON.parse(script.match(/^const frames = (.+)$/m)[1])
const source = readFileSync(new URL('workday.html', import.meta.url),'utf8')
const model = source.match(/<script>([\s\S]+?)<\/script>/)[1]
assert.ok(model === script.replace(/^const frames = .+$/m,'const frames = {}'), 'Regenerate the demo')
assert.equal(html.match(/<img [^>]*src="([^"]+)"/)[1],assets.today)
assert.doesNotMatch(html, /href="(?:system|index)\.html"/)

// Run only the data definitions, before the first DOM access.
const boundary = model.indexOf('const stage =')
assert.ok(boundary > 0)
const {screens,samples,view} = runInNewContext(
  model.slice(0,boundary) + '\n({screens,samples,view})', {}, {timeout:2000}
)
assert.deepEqual(Object.keys(assets).sort(),Object.keys(screens).sort())
for (const [name,src] of Object.entries(assets)) {
  const prefix = 'data:image/png;base64,'
  assert.ok(src.startsWith(prefix), name)
  const png = Buffer.from(src.slice(prefix.length),'base64')
  const file = readFileSync(new URL('ConversationDirections/' + name + '.png', dist))
  assert.ok(png.equals(file), name)
  assert.equal(png.readUInt32BE(16), name==='dispatch' ? 500 : 1280)
  assert.equal(png.readUInt32BE(20), name==='dispatch' ? 478 : 820)
}

const pending = new Set(['today'])
const seen = new Set()
for (const hash of pending) {
  const {screen,actions,sidebar,patches,target} = view(hash)
  seen.add(screen)
  assert.equal(target('reset'),'#today')
  for (const [image] of patches) assert.ok(Object.hasOwn(assets,image),image)
  const rectangles = []
  for (const [label,goal,x,y,w,h] of [...actions,...sidebar,...samples]) {
    const next = target(goal).slice(1)
    assert.ok(Object.hasOwn(screens,next.split('/')[0]),next)
    pending.add(next)
    if (x===undefined) continue
    assert.ok(x>=0 && y>=0 && w>0 && h>0 && x+w<=1280 && y+h<=820, label)
    for (const [left,top,right,bottom,other] of rectangles) {
      assert.ok(x+w<=left || right<=x || y+h<=top || bottom<=y, [screen,label,other].join(' / '))
    }
    rectangles.push([x,y,x+w,y+h,label])
  }
}
assert.equal(seen.size,Object.keys(screens).length)

function route(...steps) {
  let hash = 'today'
  for (const step of steps) {
    const [goal,expected=goal] = step.split('=')
    const {actions,sidebar,target} = view(hash)
    assert.ok([...actions,...sidebar,...samples].some(a=>a[1]===goal),hash+' -> '+step)
    hash = target(goal).slice(1)
    assert.equal(view(hash).screen,expected,hash)
  }
}

route('quick','start=general','requests','today=resume','quick','quickmemo',
  'requests=recorded','memo','permit','memo','requests=recorded')
route('start','general','memo','permit','quickpermit','start=permit','quickpermit','quickadded',
  'requests=delivered','memo','quickmemo','memo','added','approval','today=finished')
route('review','meeting','history','requests','history','review','share','time','draft',
  'today','quick','quickmemo','main=draft','dispatch','main=draft','start=memo')
route('slack','dismiss','stale','excluded','retry=dismiss','undo=today','gitea','today')
console.log(seen.size,'screens and',pending.size,'route states checked')
