# 테스트용 가짜 백엔드: 화면 코드를 일반 크롬에서 시험하기 위함
import time, http.server, json, os, sys, urllib.parse, socketserver
ROOT='/home/claude/sweet_picview/renderer'; OUT='/home/claude/out2'
EXT={'jpg','jpeg','jfif','png','gif','webp','bmp','svg','avif','ico'}
os.makedirs(OUT,exist_ok=True)
def listdir(d, images_only):
    r={'path':d,'dirs':[],'images':[],'error':None}
    try: names=os.listdir(d)
    except Exception as e: r['error']=str(e); return r
    for n in names:
        p=os.path.join(d,n)
        if os.path.isdir(p):
            if not images_only: r['dirs'].append({'name':n,'path':p})
        elif n.rsplit('.',1)[-1].lower() in EXT:
            st=os.stat(p); r['images'].append({'name':n,'path':p,'size':st.st_size,'mtime':st.st_mtime*1000})
    return r
class H(http.server.SimpleHTTPRequestHandler):
    def __init__(s,*a,**k): super().__init__(*a,directory=ROOT,**k)
    def log_message(s,*a): pass
    def do_GET(s):
        u=urllib.parse.urlparse(s.path)
        if u.path.startswith('/img/'):
            p=urllib.parse.unquote(u.path[5:])
            if os.environ.get('SLOW'): time.sleep(float(os.environ['SLOW']))
            try: data=open(p,'rb').read()
            except: s.send_response(404); s.end_headers(); return
            s.send_response(200); s.send_header('Access-Control-Allow-Origin','*'); s.end_headers(); s.wfile.write(data); return
        return super().do_GET()
    def do_POST(s):
        cmd=s.path.split('/')[-1]; n=int(s.headers.get('Content-Length',0)); body=s.rfile.read(n)
        def js(o):
            b=json.dumps(o).encode(); s.send_response(200); s.send_header('Content-Type','application/json'); s.end_headers(); s.wfile.write(b)
        if cmd=='save_to_path':
            t=urllib.parse.unquote(s.headers['x-path']); open(t,'wb').write(body); return js(t)
        if cmd=='save_file':
            name=urllib.parse.unquote(s.headers['x-name']); t=os.path.join(OUT,name); open(t,'wb').write(body); return js(t)
        a=json.loads(body or b'{}')
        if cmd=='read_file':
            data=open(a['path'],'rb').read(); s.send_response(200); s.end_headers(); s.wfile.write(data); return
        if cmd=='rename_files':
            done=[]
            for src,new in a['pairs']:
                t=os.path.join(os.path.dirname(src),new)
                if os.path.exists(t) and t not in [p for p,_ in a['pairs']]:
                    s.send_response(400); s.end_headers(); s.wfile.write(b'exists'); return
            tmp=[]
            for i,(src,new) in enumerate(a['pairs']):
                tp=src+'.tmp%d'%i; os.rename(src,tp); tmp.append((src,tp,os.path.join(os.path.dirname(src),new)))
            for src,tp,t in tmp: os.rename(tp,t); done.append([src,t])
            return js(done)
        if cmd=='resize_images':
            from PIL import Image
            o=a['opts']; res=[]
            for p in a['paths']:
                im=Image.open(p); w,h=im.size; s_=o['long']/max(w,h) if o['mode']=='long' else o['percent']/100
                if o['noUpscale']: s_=min(1,s_)
                d=os.path.join(os.path.dirname(p),o['subfolder']); os.makedirs(d,exist_ok=True)
                out=os.path.join(d,os.path.basename(p)); im.resize((round(w*s_),round(h*s_))).save(out)
                res.append({'path':p,'out':out,'error':None,'w':round(w*s_),'h':round(h*s_)})
            return js(res)
        if cmd=='app_version': return js('1.3.0')
        if cmd=='check_update': return js({'version':'1.3.1','current':'1.3.0','notes':None})
        if cmd=='install_update': time.sleep(0.5); return js(None)
        if cmd=='board_take_pending': return js([[p for p in os.environ.get('BOARD_PATHS','').split('|') if p], None])
        if cmd=='open_board': open('/home/claude/out2/open_board.json','w').write(json.dumps(a)); return js(None)
        if cmd=='transfer_files':
            import shutil
            d=a['dest']; os.makedirs(d,exist_ok=True); res=[]
            for p in a['paths']:
                t=os.path.join(d,os.path.basename(p))
                if os.path.exists(t):
                    if a['conflict']=='skip': res.append({'path':p,'out':None,'skipped':True,'error':None}); continue
                    if a['conflict']=='rename':
                        b,e=os.path.splitext(t); n=2
                        while os.path.exists(f'{b} ({n}){e}'): n+=1
                        t=f'{b} ({n}){e}'
                (shutil.move if a['mode']=='move' else shutil.copy)(p,t); res.append({'path':p,'out':t,'skipped':False,'error':None})
            return js(res)
        if cmd=='start_drag_files': open('/home/claude/out2/drag.json','w').write(json.dumps(a)); return js(True)
        if cmd=='file_stamp':
            try: st=os.stat(a['path']); return js([st.st_size, int(st.st_mtime*1000)])
            except Exception: return js(None)
        if cmd=='pop_take':
            f=[x for x in os.environ.get('POP_FILES','').split('|') if x]
            return js({'n':int(os.environ.get('POP_N','2')),'color':0x8E44AD,'files':f} if os.environ.get('POP_N') else None)
        if cmd=='open_pop': open('/home/claude/out2/open_pop.json','w').write(json.dumps(a)); return js(None)
        if cmd=='get_roots': return js([{'label':'홈','path':'/home/claude','kind':'special'},{'label':'/','path':'/','kind':'drive'}])
        if cmd=='list_dir': return js(listdir(a['dir'],a.get('imagesOnly')))
        if cmd=='parent_dir': return js(os.path.dirname(a['p']))
        if cmd=='get_launch_path': return js(os.environ.get('LAUNCH') or None)
        if cmd=='exif_info': return js([['카메라','TEST CAM'],['ISO','100']])
        return js(None)
socketserver.TCPServer.allow_reuse_address=True
http.server.ThreadingHTTPServer(('127.0.0.1',8765),H).serve_forever()
