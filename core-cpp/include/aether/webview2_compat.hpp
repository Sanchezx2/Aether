#pragma once

#include <windows.h>
#include <objbase.h>
#include <unknwn.h>
#include <eventtoken.h>
#include <sal.h>

#if defined(__has_include)
#if __has_include(<rpcsal.h>)
#include <rpcsal.h>
#endif
#endif

#ifndef __RPC__in
#define __RPC__in
#endif
#ifndef __RPC__in_opt
#define __RPC__in_opt
#endif
#ifndef __RPC__out
#define __RPC__out
#endif
#ifndef __RPC__deref_out_opt
#define __RPC__deref_out_opt
#endif
#ifndef __RPC__deref_opt_inout_opt
#define __RPC__deref_opt_inout_opt
#endif
#ifndef __RPC__in_ecount_full
#define __RPC__in_ecount_full(x)
#endif
#ifndef __RPC__out_ecount_full
#define __RPC__out_ecount_full(x)
#endif

#include <WebView2.h>
