import{a as e,r as t}from"./scenario-Dp3AUSPr.js";var n=`// Dummy harness kernel: adds 1 to every element of a u32 buffer. One dispatch is one tick.
@group(0) @binding(0) var<storage, read_write> data: array<u32>;

@compute @workgroup_size(256)
fn main(@builtin(global_invocation_id) gid: vec3<u32>) {
  let i = gid.x;
  if (i < arrayLength(&data)) {
    data[i] = data[i] + 1u;
  }
}
`,r=`dummy-counter`,i=`dummy-counter-equals-tick`,a=256,o=65535*a;function s(e){let t=e.elements??1<<20;if(typeof t!=`number`||!Number.isSafeInteger(t)||t<1||t>o)throw Error(`${r}: params.elements must be an integer in 1..${o}`);return t}function c({gpu:e,config:t,seed:r}){let{device:i}=e,o=s(t.params),c=o*4,l=i.createBuffer({label:`dummy-counter-data`,size:c,usage:GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_SRC|GPUBufferUsage.COPY_DST});i.queue.writeBuffer(l,0,new Uint32Array(o).fill(r>>>0));let u=i.createShaderModule({label:`dummy-counter`,code:n}),d=i.createComputePipeline({label:`dummy-counter`,layout:`auto`,compute:{module:u,entryPoint:`main`}}),f=i.createBindGroup({layout:d.getBindGroupLayout(0),entries:[{binding:0,resource:{buffer:l}}]}),p=Math.ceil(o/a);return{step(e){let t=i.createCommandEncoder({label:`dummy-counter-x${e}`}),n=t.beginComputePass({label:`dummy-counter`});n.setPipeline(d),n.setBindGroup(0,f);for(let t=0;t<e;t++)n.dispatchWorkgroups(p);n.end(),i.queue.submit([t.finish()])},readback:()=>({buffer:l,byteLength:c}),destroy:()=>l.destroy()}}var l=!1;function u(){l||(l=!0,t(r,c),e(i,({tick:e,seed:t,data:n})=>{let r=new Uint32Array(n),i=t+e>>>0,a=0,o=-1;for(let e=0;e<r.length;e++)r[e]!==i&&(a++,o<0&&(o=e));if(r.length===0)return{passed:!1,value:0,detail:`empty readback`};let s=a===0?`all ${r.length} elements = ${i} (seed ${t} + tick ${e})`:`${a} of ${r.length} elements wrong; first [${o}] = ${r[o]}, expected ${i}`;return{passed:a===0,value:r.length-a,detail:s}}))}u();export{i as DUMMY_DETECTOR,r as DUMMY_KIND,u as registerDummyScenario};