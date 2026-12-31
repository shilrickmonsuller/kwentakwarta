import http.server, threading, functools, json, pathlib, sys
from playwright.sync_api import sync_playwright
R=pathlib.Path(__file__).parent.parent; S=pathlib.Path('/tmp/shots'); S.mkdir(exist_ok=True)
class H(http.server.SimpleHTTPRequestHandler):
    def log_message(self,*a): pass
srv=http.server.ThreadingHTTPServer(('127.0.0.1',8790),functools.partial(H,directory=str(R))); threading.Thread(target=srv.serve_forever,daemon=True).start()
U='http://127.0.0.1:8790/'
errs=[]
def watch(p): p.on('pageerror',lambda e:errs.append(str(e))); p.on('console',lambda m:m.type=='error' and errs.append(m.text))
def wide(p,tag):
    w=p.evaluate("[document.documentElement.scrollWidth,innerWidth]"); assert w[0]<=w[1],(tag,w)
    t=p.evaluate("document.body.innerText"); assert not any(x in t for x in ('undefined','NaN','null','[object','-$0.00')),(tag,[x for x in ('undefined','NaN','null','[object','-$0.00') if x in t])
with sync_playwright() as pw:
    b=pw.chromium.launch()
    for name,vw,vh,theme in [('phone',390,844,'light'),('land',844,390,'light'),('tablet',1280,800,'light'),('small',360,640,'dark'),('desk',1440,900,'dark')]:
        cx=b.new_context(viewport={'width':vw,'height':vh},color_scheme=theme,service_workers='block',device_scale_factor=1); p=cx.new_page(); watch(p); p.goto(U); p.click('text=Try the demo')
        for s in ['home','invoices','invoices/INV-0002','bills','bank','items','reports','ledger','autos','settings','more','new']:
            p.goto(U+'#'+s); p.wait_for_timeout(120); wide(p,name+s); p.screenshot(path=str(S/f"{name}-{s.replace('/','_')}.png"),full_page=True)
        p.goto(U+'#invoices'); p.click('text=New invoice'); p.wait_for_timeout(300); wide(p,name+'form'); p.screenshot(path=str(S/f'{name}-form.png')); p.keyboard.press('Escape')
        p.goto(U+'#bills'); p.click('text=Add bill or expense'); p.wait_for_timeout(300); p.screenshot(path=str(S/f'{name}-billform.png')); p.keyboard.press('Escape')
        cx.close()
    # Real login flow against the stand-in database and the real rules
    cx=b.new_context(viewport={'width':1280,'height':850},service_workers='block',accept_downloads=True); 
    cx.route('**/config.js',lambda r:r.fulfill(body='window.KWENTAKWARTA_CONFIG={firebase:{apiKey:"x",projectId:"y"}}',content_type='text/javascript'))
    hooks=[]; cx.route('https://n8n.example.com/**',lambda r:(hooks.append(r.request.post_data),r.fulfill(body='ok')))
    p=cx.new_page(); watch(p)
    for f in ('window.__RULES='+json.dumps((R/'firestore.rules').read_text()),(R/'tests/rules-sim.js').read_text(),(R/'tests/fake-firebase.js').read_text()): p.add_init_script(f)
    boss={'uid':'boss','email':'your-gmail@gmail.com','displayName':'Boss'}; book={'uid':'book','email':'book@x.com','displayName':'Bea Book'}; rand={'uid':'r','email':'r@x.com','displayName':'Ran'}
    def login(u): p.evaluate("u=>{window.__next=u}",u); p.click('text=Continue with Google'); p.wait_for_timeout(200)
    F=lambda l:p.locator('dialog[open]').get_by_label(l,exact=False).first
    def save(l): p.locator('dialog[open]').get_by_role('button',name=l,exact=True).click(); p.wait_for_function("!document.querySelector('dialog[open]')",timeout=3000)
    def logout(): p.goto(U+'#settings'); p.click('text=Log out'); p.wait_for_selector('text=Continue with Google')
    p.goto(U); login(rand); p.fill('[data-key=w-name]','Sneaky'); p.click('text=Create company'); p.wait_for_selector('text=by invitation for now'); p.evaluate("__denied.length=0"); p.click('text=Log out'); p.wait_for_selector('text=Continue with Google')
    login(boss); p.fill('[data-key=w-name]','Test Co'); p.fill('[data-key=w-taxName]','VAT'); p.fill('[data-key=w-taxRate]','12'); p.fill('[data-key=w-start]','2026-01-01'); p.fill('[data-key=w-bank]','1000'); p.click('button:has-text("Create company")'); p.wait_for_selector('h1:has-text("Test Co")')
    assert '$1,000.00' in p.inner_text('.stats')
    p.goto(U+'#items'); p.click('text=Add your first item'); p.click('text=Yes, it is a product'); F('Name').fill('Mug'); F('Selling price').fill('10'); F('How many').fill('20'); F('What each').fill('4'); F('Warn me').fill('16'); save('Save'); p.wait_for_selector('text=20 in stock')
    p.goto(U+'#autos'); p.click('text=Connect n8n'); F('Webhook').fill('https://n8n.example.com/webhook/kw'); save('Save'); p.wait_for_timeout(100); p.click('text=Send a test'); p.wait_for_selector('text=Test sent')
    p.goto(U+'#invoices'); p.click('text=Make your first'); F('Customer').fill('Zed & Sons'); F('Quantity').fill('30'); p.locator('dialog[open] >> text=Save invoice').click(); p.wait_for_selector('text=Only 20 left'); F('Quantity').fill('5'); save('Save invoice'); p.wait_for_selector('h1:has-text("INV-0001")'); assert '$56.00' in p.inner_text('article.paper')
    p.wait_for_timeout(100); assert any('invoice.created' in x and 'Zed+%26+Sons' in x for x in hooks) and any('stock.low' in x for x in hooks),hooks
    p.evaluate("navigator.clipboard.writeText=async t=>{window.__clip=t}"); p.click('text=Copy link for customer'); p.wait_for_function('window.__clip'); link=p.evaluate('window.__clip')
    p.click('text=Record payment'); F('Amount').fill('6'); save('Record payment'); p.wait_for_selector('text=Part paid'); assert '$50.00' in p.inner_text('article.paper')
    # bank file
    p.goto(U+'#bank'); csv='Date,Description,Debit,Credit\n12/29/2026,ZED SONS TRANSFER,,50.00\n12/28/2026,SERVICE FEE,3.50,\n12/27/2026,MYSTERY SHOP,8.00,\n12/20/2025,OLD,1.00,\n'
    T=p.evaluate('today()'); print('today',T)
    def imp():
        with p.expect_file_chooser() as fc: p.locator('.head >> text=Import bank CSV').click()
        fc.value.set_files({'name':'b.csv','mimeType':'text/csv','buffer':csv.encode()}); p.wait_for_selector('text=Check your bank file')
    p.evaluate("addDays(today(),0)")
    # payment dates must not precede the invoice date, so use today's date in the file
    m=T.split('-'); csv=csv.replace('12/29/2026',f'{m[1]}/{m[2]}/{m[0]}'); imp(); assert '3 new lines' in p.inner_text('dialog[open]'),p.inner_text('dialog[open]'); assert 'from before your books start' in p.inner_text('dialog[open]'); save('Import'); p.wait_for_selector('text=To match (3)')
    imp(); assert '3 lines already imported' in p.inner_text('dialog[open]'); p.keyboard.press('Escape')
    row=lambda t:p.locator('.bank-line',has_text=t).first
    row('ZED').get_by_role('button',name='Confirm').click(); p.wait_for_selector('text=To match (2)'); row('SERVICE').get_by_role('button',name='Confirm').click(); p.wait_for_selector('text=To match (1)'); assert row('MYSTERY').get_by_role('button',name='Confirm').is_disabled(); row('MYSTERY').locator('select').select_option('account:6400'); row('MYSTERY').get_by_role('button',name='Confirm').click(); p.wait_for_selector('text=To match (0)'); p.screenshot(path=str(S/'cloud-bank.png'),full_page=True)
    assert 'difference' in p.inner_text('.stats') and '1 payment in your books' in p.inner_text('main')
    # reports, bill, undo
    p.goto(U+'#bills'); p.click('text=Add the first one'); F('Paid to').fill('Maker'); p.locator('dialog[open]').get_by_label('What it was for').select_option(label='Mug'); F('How many').fill('10'); F('Total paid').fill('56'); p.click('text=Work out 12%'); assert p.locator('dialog[open]').get_by_label('claim back').input_value()=='6.00'; save('Save'); p.wait_for_selector('text=10 × Mug')
    p.goto(U+'#reports'); 
    for r in ['Balance sheet','Trial balance']: p.get_by_role('button',name=r).click(); p.wait_for_selector('text=both sides are equal')
    p.click('text=Profit and loss'); p.locator('main select').select_option('This year'); print(p.inner_text('.report').replace('\n',' '))
    with p.expect_download() as d: p.click('text=Download for Excel')
    p.click('main >> text=Tax'); print(p.inner_text('.report').replace('\n',' '))
    # invoice link for a person with no login
    q=cx.new_page(); watch(q); 
    for f in ('window.__RULES='+json.dumps((R/'firestore.rules').read_text()),'sessionStorage.setItem("__db",'+json.dumps(p.evaluate("JSON.stringify([...__db()])"))+')',(R/'tests/rules-sim.js').read_text(),(R/'tests/fake-firebase.js').read_text()): q.add_init_script(f)
    q.goto(link); q.wait_for_selector('text=Paid. Thank you.'); q.screenshot(path=str(S/'cloud-link.png')); q.goto(U+'#view/aaaaaaaaaaaaaaa'); q.reload(); q.wait_for_selector('text=does not work'); q.close()
    # cancel invoice needs payments undone first
    p.goto(U+'#invoices/INV-0001'); p.click('text=Cancel invoice'); p.wait_for_selector('text=Undo its payments first')
    for _ in range(2): p.locator('section >> text=Undo').first.click(); save('Undo it'); p.wait_for_timeout(80)
    p.click('text=Cancel invoice'); save('Cancel invoice'); p.wait_for_selector('text=Cancelled. Please'); 
    p.goto(U+'#items'); p.wait_for_selector('text=30 in stock')
    # team
    p.goto(U+'#settings'); p.get_by_role('button',name='Invite',exact=True).click(); F('Their Google email').fill('Book@x.com'); F('What they can do').select_option('accountant'); save_btn=p.locator('dialog[open]').get_by_role('button',name='Invite',exact=True); save_btn.click(); p.wait_for_selector('text=Invite ready'); p.click('text=Done')
    logout(); login(book); p.wait_for_selector('text=invited you to Test Co'); p.click('text=Join'); p.wait_for_selector('h1:has-text("Test Co")'); assert p.locator('text=New invoice').count()==0; 
    for s in ['invoices','bills','bank','items','reports','ledger','autos','settings']: p.goto(U+'#'+s); p.wait_for_timeout(60); wide(p,'acct'+s)
    logout(); login(boss); p.goto(U+'#settings'); p.click('text=View only'); save('Change'); p.wait_for_selector('text=Can record'); 
    p.locator('.line',has_text='Closed books').get_by_role('button').click(); F('Nobody').fill(p.evaluate('today()')); save('Save'); p.goto(U+'#ledger'); p.click('text=Add entry'); F('What happened').fill('x'); F('Amount').fill('1'); p.locator('dialog[open]').get_by_role('button',name='Save',exact=True).click(); p.wait_for_selector('text=books are closed'); p.keyboard.press('Escape')
    logout(); login(book); p.wait_for_selector('text=New invoice'); p.goto(U+'#settings'); p.click('text=Leave'); p.locator('dialog[open]').get_by_role('button',name='Leave').click(); p.wait_for_selector('text=Set up your first company')
    p.click('text=Log out'); p.wait_for_selector('text=Continue with Google'); login(boss); p.goto(U+'#settings')
    # offline must refuse
    cx.set_offline(True); p.wait_for_timeout(100); p.locator('.line',has_text='VAT').get_by_role('button').click(); p.locator('dialog[open]').get_by_role('button',name='Save').click(); p.wait_for_selector('text=nothing was saved'); p.keyboard.press('Escape'); cx.set_offline(False); p.wait_for_timeout(100)
    p.locator('.line',has_text='Delete company').get_by_role('button').click(); F('Type Test Co').fill('Test Co'); p.locator('dialog[open]').get_by_role('button',name='Delete for good').click(); p.wait_for_selector('text=Set up your first company'); assert p.evaluate('__db().size')==0,p.evaluate('[...__db().keys()]')
    print('denied:',p.evaluate('__denied')); print('errors:',errs)
    b.close()
print('app ok')
