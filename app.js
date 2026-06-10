// ═══════════════════════════════════════════════════════════
// DRAPÉ — Armario Digital · app.js
// Sin cámara, sin eliminación de fondo, solo subida de imágenes
// ═══════════════════════════════════════════════════════════

'use strict';

// ----------------------------- INDEXEDDB -----------------------------
const DB_NAME = 'drape_db', DB_VER = 7;
const DB = (() => {
  let _db = null;
  const open = () => new Promise((res, rej) => {
    if (_db) return res(_db);
    const req = indexedDB.open(DB_NAME, DB_VER);
    req.onupgradeneeded = e => {
      const db = e.target.result;
      if (!db.objectStoreNames.contains('garments')) {
        const store = db.createObjectStore('garments', { keyPath: 'id' });
        store.createIndex('category', 'category');
        store.createIndex('favorite', 'favorite');
      }
      if (!db.objectStoreNames.contains('outfits')) db.createObjectStore('outfits', { keyPath: 'id' });
      if (!db.objectStoreNames.contains('original_images')) db.createObjectStore('original_images', { keyPath: 'id' });
    };
    req.onsuccess = e => { _db = e.target.result; res(_db); };
    req.onerror = e => rej(e.target.error);
  });
  const tx = async (store, mode, fn) => {
    const db = await open();
    return new Promise((res, rej) => {
      const t = db.transaction(store, mode);
      const s = t.objectStore(store);
      const req = fn(s);
      if (req && req.onsuccess !== undefined) {
        req.onsuccess = e => res(e.target.result);
        req.onerror = e => rej(e.target.error);
      } else {
        t.oncomplete = () => res();
        t.onerror = e => rej(e.target.error);
      }
    });
  };
  return {
    putGarment: g => tx('garments', 'readwrite', s => s.put(g)),
    deleteGarment: id => tx('garments', 'readwrite', s => s.delete(id)),
    getAllGarments: () => tx('garments', 'readonly', s => s.getAll()),
    putOutfit: o => tx('outfits', 'readwrite', s => s.put(o)),
    deleteOutfit: id => tx('outfits', 'readwrite', s => s.delete(id)),
    getAllOutfits: () => tx('outfits', 'readonly', s => s.getAll()),
    putOriginalImage: (id, blob) => tx('original_images', 'readwrite', s => s.put({ id, blob })),
    getOriginalImage: id => tx('original_images', 'readonly', s => s.get(id)),
    deleteOriginalImage: id => tx('original_images', 'readwrite', s => s.delete(id)),
    clearAll: async () => {
      await tx('garments', 'readwrite', s => s.clear());
      await tx('outfits', 'readwrite', s => s.clear());
      await tx('original_images', 'readwrite', s => s.clear());
    }
  };
})();

// ----------------------------- UTILS DE IMAGEN -----------------------------
const IMG = {
  async createThumbnail(dataURL, size = 200) {
    return new Promise(res => {
      const img = new Image();
      img.onload = () => {
        const canvas = document.createElement('canvas');
        canvas.width = size; canvas.height = size;
        const ctx = canvas.getContext('2d');
        ctx.clearRect(0, 0, size, size);
        const scale = Math.min(size / img.width, size / img.height);
        const x = (size - img.width * scale) / 2;
        const y = (size - img.height * scale) / 2;
        ctx.drawImage(img, x, y, img.width * scale, img.height * scale);
        res(canvas.toDataURL('image/jpeg', 0.7));
      };
      img.src = dataURL;
    });
  },
  dataURLtoBlob(dataURL) {
    const arr = dataURL.split(',');
    const mime = arr[0].match(/:(.*?);/)[1];
    const bstr = atob(arr[1]);
    let n = bstr.length;
    const u8arr = new Uint8Array(n);
    while (n--) u8arr[n] = bstr.charCodeAt(n);
    return new Blob([u8arr], { type: mime });
  },
  readFile(file) {
    return new Promise((res, rej) => {
      const reader = new FileReader();
      reader.onload = e => res(e.target.result);
      reader.onerror = rej;
      reader.readAsDataURL(file);
    });
  }
};

// ----------------------------- ESTADO GLOBAL -----------------------------
const State = {
  garments: [], outfits: [], currentFilter: 'all', searchQuery: '',
  canvasItems: [], selectedItemId: null, isDragging: false, dragOffset: {x:0,y:0}, dragTarget: null,
  history: [], historyIndex: -1, canvasBg: '#FAFAF8', showGrid: false, activeView: 'wardrobe',
  outfitThumbURL: null, garmentPage: 0, garmentPageSize: 50, allGarmentsIds: [], outfitPage: 0, outfitPageSize: 50,
  pushHistory() {
    this.history = this.history.slice(0, this.historyIndex + 1);
    this.history.push(JSON.parse(JSON.stringify(this.canvasItems)));
    this.historyIndex = this.history.length - 1;
    if (this.history.length > 50) { this.history.shift(); this.historyIndex--; }
  },
  undo() { if (this.historyIndex > 0) { this.historyIndex--; this.canvasItems = JSON.parse(JSON.stringify(this.history[this.historyIndex])); } },
  redo() { if (this.historyIndex < this.history.length-1) { this.historyIndex++; this.canvasItems = JSON.parse(JSON.stringify(this.history[this.historyIndex])); } }
};

// ----------------------------- DOM -----------------------------
const $ = id => document.getElementById(id);
const $$ = (sel, ctx=document) => ctx.querySelector(sel);
function toast(msg, type='default', duration=3000){
  const icons={default:'✦',success:'✓',error:'✕',warning:'!'};
  const el=document.createElement('div');
  el.className=`toast ${type}`;
  el.innerHTML=`<span class="toast-icon">${icons[type]||'✦'}</span><span>${msg}</span>`;
  $('toast-container').appendChild(el);
  setTimeout(()=>{el.classList.add('out'); setTimeout(()=>el.remove(),250);},duration);
}

// ----------------------------- NAVEGACIÓN -----------------------------
function navigateTo(viewId){
  document.querySelectorAll('.view').forEach(v=>v.classList.remove('active'));
  document.querySelectorAll('.nav-item').forEach(n=>n.classList.remove('active'));
  $(`view-${viewId}`)?.classList.add('active');
  document.querySelectorAll(`[data-view="${viewId}"]`).forEach(n=>n.classList.add('active'));
  State.activeView=viewId;
  if(viewId==='wardrobe') renderGarmentGrid(true);
  if(viewId==='favorites') renderFavorites();
  if(viewId==='outfits') renderOutfits();
  if(viewId==='canvas'){ setupCanvas(); renderCanvasSidebar(); }
}

// ----------------------------- RENDER PRENDAS (Virtual Scroll) -----------------------------
const CAT_LABELS={tops:'Tops',bottoms:'Partes de abajo',outerwear:'Exteriores',dresses:'Vestidos',shoes:'Zapatos',bags:'Bolsos',accessories:'Accesorios',other:'Otro'};

function filteredGarments(){
  let items = State.allGarmentsIds.map(id=>State.garments.find(g=>g.id===id)).filter(Boolean);
  if(State.currentFilter!=='all') items=items.filter(x=>x.category===State.currentFilter);
  if(State.searchQuery){
    const q=State.searchQuery.toLowerCase();
    items=items.filter(x=>(x.category||'').includes(q)||(x.color||'').includes(q)||(x.season||'').includes(q)||(x.tags||[]).some(t=>t.includes(q)));
  }
  return items;
}

function renderGarmentGrid(reset=true){
  if(reset){ State.garmentPage=0; State.allGarmentsIds=State.garments.map(g=>g.id); }
  const all=filteredGarments();
  const start=State.garmentPage*State.garmentPageSize;
  const visible=all.slice(start, start+State.garmentPageSize);
  const grid=$('garment-grid');
  const empty=$('empty-state');
  const countEl=$('item-count');
  countEl.textContent=`${State.garments.length} prenda${State.garments.length!==1?'s':''}`;
  if(State.garments.length===0){ empty.style.display='flex'; grid.innerHTML=''; return; }
  empty.style.display='none';
  if(reset) grid.innerHTML='';
  visible.forEach(g=>grid.appendChild(buildGarmentCard(g)));
}

function buildGarmentCard(g){
  const card=document.createElement('div');
  card.className='garment-card';
  card.dataset.id=g.id;
  const isFav=g.favorite?'active':'';
  const tagsHTML=(g.tags||[]).slice(0,3).map(t=>`<span class="card-tag">${t}</span>`).join('');
  card.innerHTML=`
    <div class="card-image-wrap"><img loading="lazy" src="${g.thumbnail}" alt="${CAT_LABELS[g.category]||'Prenda'}"><div class="card-actions">
      <button class="card-action-btn fav-btn ${isFav}" data-id="${g.id}" title="Favorito"><svg viewBox="0 0 24 24" fill="${g.favorite?'#e91e8c':'none'}" stroke="${g.favorite?'#e91e8c':'currentColor'}" stroke-width="1.5"><path d="M20.84 4.61a5.5 5.5 0 00-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 00-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 000-7.78z"/></svg></button>
      <button class="card-action-btn add-to-canvas-btn" data-id="${g.id}" title="Agregar al editor"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5"><rect x="3" y="3" width="18" height="18" rx="2"/><path d="M12 8v8M8 12h8"/></svg></button>
    </div></div>
    <div class="card-info"><div class="card-category">${CAT_LABELS[g.category]||'Prenda'}</div><div class="card-tags">${tagsHTML}</div></div>
  `;
  card.addEventListener('click', e=>{ if(!e.target.closest('.card-action-btn')) openDetailModal(g); });
  card.querySelector('.fav-btn').addEventListener('click', e=>{ e.stopPropagation(); toggleFavorite(g.id); });
  card.querySelector('.add-to-canvas-btn').addEventListener('click', e=>{ e.stopPropagation(); addToCanvas(g.id); navigateTo('canvas'); toast('Prenda agregada al editor','success'); });
  return card;
}

function renderFavorites(){
  const grid=$('favorites-grid');
  const empty=$('favorites-empty');
  const favs=State.garments.filter(g=>g.favorite);
  if(favs.length===0){ grid.innerHTML=''; empty.classList.remove('hidden'); return; }
  empty.classList.add('hidden');
  grid.innerHTML='';
  favs.forEach(g=>grid.appendChild(buildGarmentCard(g)));
}

function renderOutfits(reset=true){
  if(reset) State.outfitPage=0;
  const start=State.outfitPage*State.outfitPageSize;
  const visible=State.outfits.slice(start, start+State.outfitPageSize);
  const grid=$('outfits-grid');
  const empty=$('outfits-empty');
  const countEl=$('outfits-count');
  countEl.textContent=`${State.outfits.length} outfit${State.outfits.length!==1?'s':''}`;
  if(State.outfits.length===0){ grid.innerHTML=''; empty.style.display='flex'; return; }
  empty.style.display='none';
  if(reset) grid.innerHTML='';
  visible.forEach(o=>grid.appendChild(buildOutfitCard(o)));
}

function buildOutfitCard(o){
  const card=document.createElement('div');
  card.className='outfit-card';
  const date=new Date(o.created).toLocaleDateString('es',{day:'2-digit',month:'long',year:'numeric'});
  card.innerHTML=`
    <div class="outfit-preview"><img loading="lazy" src="${o.thumbnail}" alt="${o.name}"></div>
    <div class="outfit-info"><div class="outfit-name">${o.name}</div><div class="outfit-date">${date}${o.description?' · '+o.description:''}</div></div>
    <div class="outfit-actions"><button class="outfit-action" data-action="edit" data-id="${o.id}">Editar</button><button class="outfit-action" data-action="export" data-id="${o.id}">Exportar</button><button class="outfit-action danger" data-action="delete" data-id="${o.id}">Eliminar</button></div>
  `;
  card.querySelectorAll('.outfit-action').forEach(btn=>{
    btn.addEventListener('click',e=>{
      const action=e.target.dataset.action, id=e.target.dataset.id;
      if(action==='delete') deleteOutfit(id);
      if(action==='export') exportOutfit(id);
      if(action==='edit') loadOutfitToCanvas(id);
    });
  });
  return card;
}

// ----------------------------- SUBIDA DE PRENDAS -----------------------------
let uploadedFiles=[], selectedColor='', selectedSeason='all';
function openUploadModal(){
  uploadedFiles=[];
  selectedColor=''; selectedSeason='all';
  $('upload-preview').classList.add('hidden');
  $('upload-footer').classList.add('hidden');
  $('upload-zone').style.display='block';
  $('preview-images').innerHTML='';
  $('meta-tags').value='';
  $('meta-category').value='tops';
  document.querySelectorAll('.color-swatch').forEach(s=>s.classList.remove('active'));
  document.querySelectorAll('.season-chip').forEach(s=>{ s.classList.remove('active'); if(s.dataset.season==='all') s.classList.add('active'); });
  $('upload-modal').classList.remove('hidden');
}
async function handleFiles(files){
  const valid=Array.from(files).filter(f=>f.type.startsWith('image/') && f.size<20*1024*1024);
  if(valid.length===0){ toast('Sin archivos válidos (máx 20MB)','error'); return; }
  $('upload-zone').style.display='none';
  $('upload-preview').classList.remove('hidden');
  $('upload-footer').classList.remove('hidden');
  for(const file of valid){
    const item=document.createElement('div');
    item.className='preview-item';
    item.innerHTML=`<img src="" alt=""><div class="preview-status processing">Procesando...</div>`;
    $('preview-images').appendChild(item);
    const dataURL=await IMG.readFile(file);
    item.querySelector('img').src=dataURL;
    uploadedFiles.push({ file, dataURL, item });
  }
}
$('upload-zone').addEventListener('click',()=>$('file-input').click());
$('browse-btn').addEventListener('click',e=>{ e.stopPropagation(); $('file-input').click(); });
$('file-input').addEventListener('change',e=>handleFiles(e.target.files));
$('upload-zone').addEventListener('dragover',e=>{ e.preventDefault(); $('upload-zone').classList.add('drag-over'); });
$('upload-zone').addEventListener('dragleave',()=>$('upload-zone').classList.remove('drag-over'));
$('upload-zone').addEventListener('drop',e=>{ e.preventDefault(); $('upload-zone').classList.remove('drag-over'); handleFiles(e.dataTransfer.files); });
$('upload-btn').addEventListener('click',openUploadModal);
$('upload-btn-empty').addEventListener('click',openUploadModal);
$('upload-modal-close').addEventListener('click',()=>$('upload-modal').classList.add('hidden'));
$('upload-cancel').addEventListener('click',()=>$('upload-modal').classList.add('hidden'));
document.querySelectorAll('.color-swatch').forEach(s=>{
  s.addEventListener('click',()=>{
    document.querySelectorAll('.color-swatch').forEach(x=>x.classList.remove('active'));
    s.classList.add('active');
    selectedColor=s.dataset.color;
  });
});
document.querySelectorAll('.season-chip').forEach(s=>{
  s.addEventListener('click',()=>{
    document.querySelectorAll('.season-chip').forEach(x=>x.classList.remove('active'));
    s.classList.add('active');
    selectedSeason=s.dataset.season;
  });
});
$('upload-confirm').addEventListener('click',async()=>{
  if(!uploadedFiles.length) return;
  const btn=$('upload-confirm');
  btn.disabled=true;
  const statusEl=$('processing-status');
  for(let i=0;i<uploadedFiles.length;i++){
    const { dataURL, item } = uploadedFiles[i];
    statusEl.textContent=`Procesando imagen ${i+1} de ${uploadedFiles.length}…`;
    item.querySelector('.preview-status').textContent = 'Generando miniatura...';
    try{
      const thumb = await IMG.createThumbnail(dataURL, 200);
      const blob = IMG.dataURLtoBlob(dataURL);
      const garmentId = `g_${Date.now()}_${Math.random().toString(36).slice(2)}_${i}`;
      await DB.putOriginalImage(garmentId, blob);
      const garment = {
        id: garmentId, thumbnail: thumb, category: $('meta-category').value,
        color: selectedColor, season: selectedSeason,
        tags: $('meta-tags').value.split(',').map(t=>t.trim()).filter(Boolean),
        favorite: false, created: Date.now()
      };
      await DB.putGarment(garment);
      State.garments.push(garment);
      State.allGarmentsIds.push(garment.id);
      item.querySelector('.preview-status').textContent = '✓ Listo';
      item.querySelector('.preview-status').className = 'preview-status done';
    }catch(err){
      item.querySelector('.preview-status').textContent = 'Error';
      item.querySelector('.preview-status').className = 'preview-status error';
      console.error(err);
    }
  }
  statusEl.textContent='¡Todo listo!';
  setTimeout(()=>{
    $('upload-modal').classList.add('hidden');
    btn.disabled=false;
    renderGarmentGrid(true);
    renderCanvasSidebar();
    toast(`${uploadedFiles.length} prenda${uploadedFiles.length>1?'s':''} agregada${uploadedFiles.length>1?'s':''}`,'success');
  },500);
});

// ----------------------------- ACCIONES PRENDAS -----------------------------
async function toggleFavorite(id){
  const g=State.garments.find(x=>x.id===id);
  if(!g) return;
  g.favorite=!g.favorite;
  await DB.putGarment(g);
  renderGarmentGrid(true);
  if(State.activeView==='favorites') renderFavorites();
  toast(g.favorite?'Agregado a favoritos':'Eliminado de favoritos',g.favorite?'success':'default');
}
async function deleteGarment(id){
  if(!confirm('¿Eliminar esta prenda?')) return;
  State.garments=State.garments.filter(g=>g.id!==id);
  State.allGarmentsIds=State.allGarmentsIds.filter(i=>i!==id);
  await DB.deleteGarment(id);
  await DB.deleteOriginalImage(id);
  $('detail-modal').classList.add('hidden');
  renderGarmentGrid(true);
  renderCanvasSidebar();
  toast('Prenda eliminada','default');
}
function openDetailModal(g){
  DB.getOriginalImage(g.id).then(original=>{
    const url=URL.createObjectURL(original.blob);
    $('detail-content').innerHTML=`
      <div class="detail-image"><img src="${url}" alt="Prenda"></div>
      <div class="detail-info">
        <div><div class="detail-label">Categoría</div><div>${CAT_LABELS[g.category]||'Prenda'}</div></div>
        ${g.color?`<div><div class="detail-label">Color</div><div style="display:flex;align-items:center;gap:.5rem"><span style="width:16px;height:16px;border-radius:50%;background:${g.color};border:1px solid #ccc"></span><span>${g.color}</span></div></div>`:''}
        <div><div class="detail-label">Temporada</div><div>${g.season==='all'?'Todo el año':g.season}</div></div>
        <div><div class="detail-label">Etiquetas</div><div>${(g.tags||[]).map(t=>`<span class="detail-tag">${t}</span>`).join('')}</div></div>
        <div class="detail-actions">
          <button class="detail-btn primary" onclick="addToCanvas('${g.id}');navigateTo('canvas');$('detail-modal').classList.add('hidden')">Agregar al editor</button>
          <button class="detail-btn" onclick="toggleFavorite('${g.id}')">${g.favorite?'♥ Quitar favorito':'♡ Favorito'}</button>
          <button class="detail-btn danger" onclick="deleteGarment('${g.id}')">Eliminar</button>
        </div>
      </div>
    `;
    $('detail-modal').classList.remove('hidden');
  });
}
$('detail-modal-close').addEventListener('click',()=>$('detail-modal').classList.add('hidden'));

// ----------------------------- CANVAS ENGINE -----------------------------
let canvas, ctx;
const CANVAS_W=800, CANVAS_H=1000;
const imgCache=new Map();
async function loadImageForCanvas(garmentId){
  if(imgCache.has(garmentId)) return imgCache.get(garmentId);
  const original=await DB.getOriginalImage(garmentId);
  if(!original || !original.blob) throw new Error(`Imagen no encontrada: ${garmentId}`);
  const url=URL.createObjectURL(original.blob);
  const img=new Image();
  await new Promise((res,rej)=>{ img.onload=res; img.onerror=rej; img.src=url; });
  imgCache.set(garmentId,img);
  return img;
}
function setupCanvas(){
  canvas=$('outfit-canvas');
  if(!canvas) return;
  canvas.width=CANVAS_W; canvas.height=CANVAS_H;
  ctx=canvas.getContext('2d');
  const container=$('canvas-container');
  const scale=Math.min((container.offsetWidth-32)/CANVAS_W, (container.offsetHeight-32)/CANVAS_H, 1);
  canvas.style.width=`${CANVAS_W*scale}px`;
  canvas.style.height=`${CANVAS_H*scale}px`;
  canvas.style.background=State.canvasBg;
  renderCanvas();
  bindCanvasEvents();
  $('canvas-hint').style.display=State.canvasItems.length?'none':'flex';
}
async function renderCanvas(){
  if(!ctx) return;
  ctx.clearRect(0,0,CANVAS_W,CANVAS_H);
  ctx.fillStyle=State.canvasBg;
  ctx.fillRect(0,0,CANVAS_W,CANVAS_H);
  const sorted=[...State.canvasItems].sort((a,b)=>(a.z||0)-(b.z||0));
  for(const item of sorted){
    try{
      const img=await loadImageForCanvas(item.garmentId);
      ctx.save();
      ctx.globalAlpha=(item.opacity||100)/100;
      ctx.translate(item.x+item.w/2, item.y+item.h/2);
      ctx.rotate((item.rotate||0)*Math.PI/180);
      ctx.drawImage(img, -item.w/2, -item.h/2, item.w, item.h);
      if(item.id===State.selectedItemId){
        ctx.globalAlpha=1;
        ctx.strokeStyle='#B8966E';
        ctx.lineWidth=2/(canvas.offsetWidth/CANVAS_W);
        ctx.setLineDash([6,3]);
        ctx.strokeRect(-item.w/2, -item.h/2, item.w, item.h);
        ctx.setLineDash([]);
        const hw=8,hh=8;
        const corners=[[-item.w/2,-item.h/2],[item.w/2-hw,-item.h/2],[-item.w/2,item.h/2-hh],[item.w/2-hw,item.h/2-hh]];
        ctx.fillStyle='#fff';
        ctx.strokeStyle='#B8966E';
        ctx.lineWidth=1.5;
        corners.forEach(([cx,cy])=>{ ctx.fillRect(cx,cy,hw,hh); ctx.strokeRect(cx,cy,hw,hh); });
        ctx.fillStyle='#B8966E';
        ctx.beginPath();
        ctx.arc(0, -item.h/2-16, 5, 0, Math.PI*2);
        ctx.fill();
      }
      ctx.restore();
    }catch(err){ console.warn(`Error renderizando prenda ${item.garmentId}`,err); }
  }
}
function canvasCoords(e){
  const rect=canvas.getBoundingClientRect();
  const scaleX=CANVAS_W/rect.width, scaleY=CANVAS_H/rect.height;
  const pt=e.touches?e.touches[0]:e;
  return { x:(pt.clientX-rect.left)*scaleX, y:(pt.clientY-rect.top)*scaleY };
}
function hitTest(cx,cy){
  const sorted=[...State.canvasItems].sort((a,b)=>(b.z||0)-(a.z||0));
  for(const item of sorted){
    const hw=item.w/2, hh=item.h/2;
    const cx2=item.x+hw, cy2=item.y+hh;
    const angle=-(item.rotate||0)*Math.PI/180;
    const dx=cx-cx2, dy=cy-cy2;
    const lx=dx*Math.cos(angle)-dy*Math.sin(angle);
    const ly=dx*Math.sin(angle)+dy*Math.cos(angle);
    if(Math.abs(lx)<=hw && Math.abs(ly)<=hh) return item;
  }
  return null;
}
function bindCanvasEvents(){
  if(canvas._bound) return;
  canvas._bound=true;
  const startDrag=e=>{
    e.preventDefault();
    const {x,y}=canvasCoords(e);
    const hit=hitTest(x,y);
    if(hit){
      State.selectedItemId=hit.id;
      State.isDragging=true;
      State.dragTarget=hit;
      State.dragOffset={ x:x-hit.x, y:y-hit.y };
      State.pushHistory();
      updatePropsPanel();
    }else{ State.selectedItemId=null; updatePropsPanel(); }
    renderCanvas();
  };
  const moveDrag=e=>{
    if(!State.isDragging || !State.dragTarget) return;
    e.preventDefault();
    const {x,y}=canvasCoords(e);
    State.dragTarget.x=Math.round(x-State.dragOffset.x);
    State.dragTarget.y=Math.round(y-State.dragOffset.y);
    updatePropsPanel();
    renderCanvas();
  };
  const endDrag=()=>{ State.isDragging=false; };
  canvas.addEventListener('mousedown',startDrag);
  canvas.addEventListener('mousemove',moveDrag);
  canvas.addEventListener('mouseup',endDrag);
  canvas.addEventListener('touchstart',startDrag,{passive:false});
  canvas.addEventListener('touchmove',moveDrag,{passive:false});
  canvas.addEventListener('touchend',endDrag);
  const container=$('canvas-container');
  container.addEventListener('dragover',e=>{ e.preventDefault(); container.classList.add('canvas-drop-active'); });
  container.addEventListener('dragleave',()=>container.classList.remove('canvas-drop-active'));
  container.addEventListener('drop',e=>{
    e.preventDefault();
    container.classList.remove('canvas-drop-active');
    const id=e.dataTransfer.getData('garment-id');
    if(id){
      const rect=canvas.getBoundingClientRect();
      const scaleX=CANVAS_W/rect.width, scaleY=CANVAS_H/rect.height;
      const x=(e.clientX-rect.left)*scaleX-100;
      const y=(e.clientY-rect.top)*scaleY-150;
      addToCanvas(id,x,y);
    }
  });
}
function addToCanvas(garmentId, x, y){
  const g=State.garments.find(g=>g.id===garmentId);
  if(!g){ toast('Prenda no encontrada','error'); return; }
  const item={
    id:`ci_${Date.now()}_${Math.random().toString(36).slice(2)}`,
    garmentId, x:x??150, y:y??100, w:250, h:350, rotate:0, opacity:100,
    z:State.canvasItems.length
  };
  State.canvasItems.push(item);
  State.selectedItemId=item.id;
  $('canvas-hint').style.display='none';
  State.pushHistory();
  renderCanvas();
  updatePropsPanel();
}
function removeFromCanvas(){
  if(!State.selectedItemId) return;
  State.canvasItems=State.canvasItems.filter(i=>i.id!==State.selectedItemId);
  State.selectedItemId=null;
  State.pushHistory();
  renderCanvas();
  updatePropsPanel();
  if(State.canvasItems.length===0) $('canvas-hint').style.display='flex';
}
function updatePropsPanel(){
  const item=State.canvasItems.find(i=>i.id===State.selectedItemId);
  const content=$('props-content');
  const empty=$$('.props-empty');
  if(!item){
    content.classList.add('hidden');
    empty.style.display='block';
    return;
  }
  content.classList.remove('hidden');
  empty.style.display='none';
  $('prop-x').value=Math.round(item.x);
  $('prop-y').value=Math.round(item.y);
  $('prop-w').value=Math.round(item.w);
  $('prop-h').value=Math.round(item.h);
  $('prop-rotate').value=item.rotate||0;
  $('prop-rotate-val').textContent=`${Math.round(item.rotate||0)}°`;
  $('prop-opacity').value=item.opacity??100;
  $('prop-opacity-val').textContent=`${item.opacity??100}%`;
}
function bindPropsEvents(){
  const getItem=()=>State.canvasItems.find(i=>i.id===State.selectedItemId);
  ['prop-x','prop-y','prop-w','prop-h'].forEach(id=>{
    $(id).addEventListener('input',()=>{
      const item=getItem(); if(!item) return;
      if(id==='prop-x') item.x=+$(id).value;
      if(id==='prop-y') item.y=+$(id).value;
      if(id==='prop-w'){
        const ratio=item.h/item.w;
        item.w=+$(id).value;
        if($('prop-lock-ratio').checked){ item.h=Math.round(item.w*ratio); $('prop-h').value=item.h; }
      }
      if(id==='prop-h'){
        const ratio=item.w/item.h;
        item.h=+$(id).value;
        if($('prop-lock-ratio').checked){ item.w=Math.round(item.h*ratio); $('prop-w').value=item.w; }
      }
      renderCanvas();
    });
  });
  $('prop-rotate').addEventListener('input',()=>{ const i=getItem(); if(i){ i.rotate=+$('prop-rotate').value; $('prop-rotate-val').textContent=`${i.rotate}°`; renderCanvas(); } });
  $('prop-opacity').addEventListener('input',()=>{ const i=getItem(); if(i){ i.opacity=+$('prop-opacity').value; $('prop-opacity-val').textContent=`${i.opacity}%`; renderCanvas(); } });
  $('btn-layer-front').addEventListener('click',()=>{ const i=getItem(); if(i){ const maxZ=Math.max(...State.canvasItems.map(i=>i.z||0)); i.z=maxZ+1; renderCanvas(); } });
  $('btn-layer-back').addEventListener('click',()=>{ const i=getItem(); if(i){ const minZ=Math.min(...State.canvasItems.map(i=>i.z||0)); i.z=minZ-1; renderCanvas(); } });
  $('btn-layer-up').addEventListener('click',()=>{ const i=getItem(); if(i){ i.z=(i.z||0)+1; renderCanvas(); } });
  $('btn-layer-down').addEventListener('click',()=>{ const i=getItem(); if(i){ i.z=(i.z||0)-1; renderCanvas(); } });
  $('btn-delete-item').addEventListener('click',removeFromCanvas);
}
function renderCanvasSidebar(){
  const list=$('canvas-garment-list');
  if(!list) return;
  list.innerHTML='';
  State.garments.forEach(g=>{
    const thumb=document.createElement('div');
    thumb.className='canvas-thumb';
    thumb.draggable=true;
    thumb.innerHTML=`<img loading="lazy" src="${g.thumbnail}" alt="">`;
    thumb.addEventListener('dragstart',e=>{ e.dataTransfer.setData('garment-id',g.id); });
    thumb.addEventListener('click',()=>{ addToCanvas(g.id); renderCanvas(); });
    list.appendChild(thumb);
  });
}
// Botones del lienzo
$('btn-clear-canvas')?.addEventListener('click',()=>{
  if(!State.canvasItems.length || !confirm('¿Limpiar lienzo?')) return;
  State.canvasItems=[]; State.selectedItemId=null; State.pushHistory(); renderCanvas(); updatePropsPanel(); $('canvas-hint').style.display='flex';
});
$('btn-undo')?.addEventListener('click',()=>{ State.undo(); renderCanvas(); updatePropsPanel(); });
$('btn-redo')?.addEventListener('click',()=>{ State.redo(); renderCanvas(); updatePropsPanel(); });
$('btn-grid-toggle')?.addEventListener('click',()=>{ State.showGrid=!State.showGrid; $('canvas-container').classList.toggle('grid-visible',State.showGrid); });
document.querySelectorAll('.bg-swatch').forEach(s=>{
  s.addEventListener('click',()=>{
    if(s.dataset.bg==='custom') return;
    document.querySelectorAll('.bg-swatch').forEach(x=>x.classList.remove('active'));
    s.classList.add('active');
    State.canvasBg=s.dataset.bg;
    if(canvas){ canvas.style.background=State.canvasBg; renderCanvas(); }
  });
});
$('custom-bg-color')?.addEventListener('input',e=>{
  document.querySelectorAll('.bg-swatch').forEach(x=>x.classList.remove('active'));
  State.canvasBg=e.target.value;
  if(canvas){ canvas.style.background=State.canvasBg; renderCanvas(); }
});
$('btn-save-outfit')?.addEventListener('click',()=>{
  if(!State.canvasItems.length){ toast('Lienzo vacío','warning'); return; }
  const thumb=$('outfit-preview-thumb');
  thumb.innerHTML='';
  const previewCanvas=document.createElement('canvas');
  previewCanvas.width=CANVAS_W; previewCanvas.height=CANVAS_H;
  previewCanvas.getContext('2d').drawImage(canvas,0,0);
  thumb.appendChild(previewCanvas);
  State.outfitThumbURL=canvas.toDataURL('image/jpeg',0.85);
  $('outfit-name').value='';
  $('outfit-desc').value='';
  $('save-outfit-modal').classList.remove('hidden');
});
$('save-modal-close')?.addEventListener('click',()=>$('save-outfit-modal').classList.add('hidden'));
$('save-modal-cancel')?.addEventListener('click',()=>$('save-outfit-modal').classList.add('hidden'));
$('save-modal-confirm')?.addEventListener('click',async()=>{
  const name=$('outfit-name').value.trim()||'Mi Outfit';
  const desc=$('outfit-desc').value.trim();
  const outfit={ id:`o_${Date.now()}_${Math.random().toString(36).slice(2)}`, name, description:desc, thumbnail:State.outfitThumbURL, items:JSON.parse(JSON.stringify(State.canvasItems)), canvasBg:State.canvasBg, created:Date.now() };
  await DB.putOutfit(outfit);
  State.outfits.push(outfit);
  $('save-outfit-modal').classList.add('hidden');
  toast(`Outfit "${name}" guardado`,'success');
  renderOutfits();
});
$('btn-export-outfit')?.addEventListener('click',()=>{
  if(!canvas) return;
  const exportCanvas=document.createElement('canvas');
  exportCanvas.width=CANVAS_W*2; exportCanvas.height=CANVAS_H*2;
  const eCtx=exportCanvas.getContext('2d');
  eCtx.scale(2,2);
  eCtx.fillStyle=State.canvasBg;
  eCtx.fillRect(0,0,CANVAS_W,CANVAS_H);
  eCtx.drawImage(canvas,0,0);
  const link=document.createElement('a');
  link.download=`drape-outfit-${Date.now()}.png`;
  link.href=exportCanvas.toDataURL('image/png');
  link.click();
  toast('Outfit exportado en alta resolución','success');
});
async function exportOutfit(id){
  const o=State.outfits.find(x=>x.id===id);
  if(!o) return;
  const link=document.createElement('a');
  link.download=`drape-${o.name.replace(/\s+/g,'_')}.png`;
  link.href=o.thumbnail;
  link.click();
  toast('Outfit exportado','success');
}
async function loadOutfitToCanvas(id){
  const o=State.outfits.find(x=>x.id===id);
  if(!o) return;
  State.canvasItems=JSON.parse(JSON.stringify(o.items));
  State.canvasBg=o.canvasBg||'#FAFAF8';
  State.selectedItemId=null;
  State.pushHistory();
  navigateTo('canvas');
  setTimeout(()=>{ renderCanvas(); updatePropsPanel(); },100);
  toast(`Outfit "${o.name}" cargado`,'success');
}
async function deleteOutfit(id){
  if(!confirm('¿Eliminar outfit?')) return;
  State.outfits=State.outfits.filter(o=>o.id!==id);
  await DB.deleteOutfit(id);
  renderOutfits();
  toast('Outfit eliminado','default');
}
// Filtros y búsqueda
$('search-input')?.addEventListener('input',e=>{ State.searchQuery=e.target.value.toLowerCase(); renderGarmentGrid(true); });
document.querySelectorAll('.filter-chip').forEach(chip=>{
  chip.addEventListener('click',()=>{
    document.querySelectorAll('.filter-chip').forEach(c=>c.classList.remove('active'));
    chip.classList.add('active');
    State.currentFilter=chip.dataset.filter;
    renderGarmentGrid(true);
  });
});
// Settings
$('btn-clear-all')?.addEventListener('click',async()=>{
  if(!confirm('¿Eliminar TODAS las prendas y outfits? Acción irreversible')) return;
  await DB.clearAll();
  State.garments=[]; State.outfits=[]; State.allGarmentsIds=[]; State.canvasItems=[]; State.selectedItemId=null;
  renderGarmentGrid(true); renderOutfits(); renderCanvasSidebar();
  toast('Armario limpiado','default');
});
$('btn-export-all')?.addEventListener('click',()=>toast('Exportación ZIP próximamente','warning'));
// Virtual scroll
function setupVirtualScroll(containerId, loadMore){
  const container=document.getElementById(containerId);
  if(!container) return;
  const observer=new IntersectionObserver(entries=>{ entries.forEach(e=>{ if(e.isIntersecting) loadMore(); }); }, { root:container, rootMargin:'200px' });
  const loader=container.querySelector('.loader');
  if(loader) observer.observe(loader);
}
function loadMoreGarments(){
  if(State.garmentPage*State.garmentPageSize >= filteredGarments().length) return;
  State.garmentPage++;
  renderGarmentGrid(false);
}
function loadMoreOutfits(){
  if(State.outfitPage*State.outfitPageSize >= State.outfits.length) return;
  State.outfitPage++;
  renderOutfits(false);
}
// INICIALIZACIÓN
async function init() {
  State.garments = await DB.getAllGarments();
  State.outfits = await DB.getAllOutfits();
  State.allGarmentsIds = State.garments.map(g => g.id);
  renderGarmentGrid(true);
  setupVirtualScroll('wardrobe-scroll-container', loadMoreGarments);
  setupVirtualScroll('outfits-scroll-container', loadMoreOutfits);
  bindPropsEvents();
  document.querySelectorAll('.nav-item[data-view]').forEach(btn=>btn.addEventListener('click',()=>navigateTo(btn.dataset.view)));
  document.querySelectorAll('[data-goto]').forEach(btn=>btn.addEventListener('click',()=>navigateTo(btn.dataset.goto)));
  document.querySelectorAll('.modal-overlay').forEach(overlay=>{ overlay.addEventListener('click',e=>{ if(e.target===overlay) overlay.classList.add('hidden'); }); });
  window.addEventListener('resize',()=>{
    if(State.activeView==='canvas' && canvas){
      const container=$('canvas-container');
      const scale=Math.min((container.offsetWidth-32)/CANVAS_W, (container.offsetHeight-32)/CANVAS_H, 1);
      canvas.style.width=`${CANVAS_W*scale}px`;
      canvas.style.height=`${CANVAS_H*scale}px`;
      renderCanvas();
    }
  });
  $('app').classList.remove('hidden');
}
init();