// The pilot and passengers share the carrier's measurement. Expire it at
// the end of the sample lifetime even when the next request is still pending.
export function carrierRange(write,select,schedule=setTimeout,cancel=clearTimeout){
  let automatic=true,timer;
  function clear(){
    cancel(timer);
    select(null);
    if(automatic)write('');
  }
  return {
    clear,
    setAutomatic(enabled){
      automatic=enabled;
      if(enabled)write('');
    },
    receive(id,km,age){
      cancel(timer);
      timer=schedule(clear,5000-age);
      select(id);
      if(automatic)write(km==null?'':String(km));
    }
  };
}
