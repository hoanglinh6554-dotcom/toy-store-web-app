function fail(message) { throw Object.assign(new Error(message), {status:400,statusCode:400}); }
function integer(v,min=1,max=2147483647) { if(String(v??'').trim()==='' || !Number.isInteger(Number(v)) || Number(v)<min || Number(v)>max) fail('Invalid integer'); return Number(v); }
function money(v) { if(String(v??'').trim()==='' || !Number.isFinite(Number(v)) || Number(v)<0 || Number(v)>1e12 || Math.abs(Number(v)*100-Math.round(Number(v)*100))>0.001) fail('Invalid amount'); return Number(v); }
function text(v,max,required=false) { const s=String(v??'').trim(); if(s.length>max || (required&&!s)) fail('Invalid text'); return s; }
function discount(type,value,total) { total=money(total); value=money(value); if(!['Percent','Fixed'].includes(type)||value<=0||(type==='Percent'&&value>100)) fail('Invalid discount'); return Math.min(total,Math.round((type==='Percent'?total*value/100:value)*100)/100); }
function points(total) { return Math.floor(money(total)/10000); }
function promotion(body) { const Code=text(body.Code,50,true).toUpperCase(), DiscountType=body.DiscountType, DiscountValue=money(body.DiscountValue); discount(DiscountType,DiscountValue,0); const StartDate=new Date(body.StartDate),EndDate=new Date(body.EndDate); if(!Number.isFinite(+StartDate)||!Number.isFinite(+EndDate)||EndDate<=StartDate) fail('Invalid dates'); return {Code,DiscountType,DiscountValue,StartDate,EndDate}; }
module.exports={fail,integer,money,text,discount,points,promotion};
