#![no_std]
#[panic_handler]
fn panic(_: &core::panic::PanicInfo) -> ! { core::arch::wasm32::unreachable() }
static mut BLOCK:[f64;10000]=[0.;10000];
#[unsafe(no_mangle)]
pub extern "C" fn buffer()->*mut f64{core::ptr::addr_of_mut!(BLOCK).cast()}
#[unsafe(no_mangle)]
pub extern "C" fn analyze(n:usize)->f64{
 if n==0||n>10000{return f64::NAN}
 // The host gives the module exclusive access to this fixed block.
 let values=unsafe{core::slice::from_raw_parts(buffer(),n)};
 values.iter().sum::<f64>()/n as f64
}
