import React from 'react';
export default function EdnexBrand(){
 return <footer aria-label="Powered by Acura Bizsol" style={{display:'flex',flexWrap:'wrap',alignItems:'center',justifyContent:'space-between',gap:'12px 24px',padding:'10px 24px',background:'#081f2c',color:'#94acbb',fontSize:12,lineHeight:1.3,boxSizing:'border-box',width:'100%',flexShrink:0}}>
  <div style={{display:'flex',alignItems:'center',gap:10}}><span aria-hidden="true" style={{display:'grid',placeItems:'center',width:32,height:32,borderRadius:12,background:'#11776e',color:'#fff',fontSize:22,fontWeight:800}}>e</span><span><strong style={{display:'block',fontSize:19,color:'#fff',letterSpacing:'-.65px',lineHeight:1.1}}>edneX</strong><span style={{fontSize:11}}>by Acura Bizsol</span></span></div>
  <span>© {new Date().getFullYear()} Acura Bizsol. All rights reserved.</span>
  <a href="mailto:acurabizsol272@gmail.com" style={{color:'#c7e5e6',textDecoration:'none'}}>acurabizsol272@gmail.com</a>
 </footer>;
}
