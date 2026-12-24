import {transform} from 'sucrase';
import React from 'react';
import * as ReactDOM from 'react-dom';
import * as client from 'react-dom/client';
import * as jsx from 'react/jsx-runtime';
import clsx from 'clsx';
import dayjs from 'dayjs';

const packages=new Map(Object.entries({
  react:React,'react-dom':ReactDOM,'react-dom/client':client,'react/jsx-runtime':jsx,
  clsx:Object.assign(clsx,{clsx}),dayjs
}));
window.React=React;
const cache=new Map();
function report(error){
  const message=String(error?.message||error).slice(0,900);
  console.error(message);
  const notice=document.createElement('pre');
  notice.style.cssText='position:fixed;inset:10px 10px auto;z-index:2147483647;padding:16px;background:#251b28;color:#ffcfce;white-space:pre-wrap;overflow-wrap:anywhere';
  notice.textContent='Preview error\n'+message;
  document.body.append(notice);
}
try{
  const {entry,component,modules}=JSON.parse(document.getElementById('qc-modules').textContent);
  function load(path){
    if(cache.has(path))return cache.get(path).exports;
    if(!Object.hasOwn(modules,path))throw Error('Missing module: '+path);
    const {code,links}=modules[path],mod={exports:{}};
    cache.set(path,mod);
    function resolve(id){
      if(packages.has(id))return packages.get(id);
      if(Object.hasOwn(links,id))return load(links[id]);
      throw Error(path+': '+id+' is unavailable. Check local paths. Bundled npm packages: react, react-dom, clsx, dayjs.');
    }
    if(path.endsWith('.css')){
      const style=document.createElement('style');style.textContent=code;document.head.append(style);
    }else if(path.endsWith('.json'))mod.exports=JSON.parse(code);
    else{
      const transforms=['imports'];
      if(/\.tsx?$/.test(path))transforms.push('typescript');
      if(!path.endsWith('.ts'))transforms.push('jsx');
      const output=transform(code,{filePath:path,transforms,jsxRuntime:'automatic',production:true}).code;
      new Function('module','exports','require','ReactGlobal','"use strict";\n'+output+'\n//# sourceURL='+encodeURI(path))(mod,mod.exports,resolve,React);
    }
    return mod.exports;
  }
  const main=load(entry);
  if(component){
    const App=main.default||main.App||main;
    client.createRoot(document.getElementById('root')).render(React.createElement(App));
  }
  console.log('Preview loaded: '+entry+' · React '+React.version);
}catch(error){report(error)}
