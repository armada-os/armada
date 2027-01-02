// Read native declarations without constructing a virtual device.
use quote::quote;
use std::{collections::HashMap, env, fs, path::{Path, PathBuf}};
use syn::{visit::{self, Visit}, Expr, ImplItem, Item, Stmt};

fn module(path: &Path) -> Vec<Item> {
    println!("cargo:rerun-if-changed={}", path.display());
    syn::parse_file(&fs::read_to_string(path).unwrap()).unwrap().items
}

#[derive(Default)]
struct Calls<'a> {
    constructors: Vec<String>,
    keys: Option<&'a Expr>,
    axes: Vec<&'a Expr>,
}

impl<'a> Visit<'a> for Calls<'a> {
    fn visit_path(&mut self, path: &'a syn::Path) {
        let mut parts = path.segments.iter().rev();
        if let (Some(method), Some(driver)) = (parts.next(), parts.next()) {
            if method.ident == "new" {
                self.constructors.push(driver.ident.to_string());
            }
        }
    }

    fn visit_expr_method_call(&mut self, call: &'a syn::ExprMethodCall) {
        if call.method == "with_keys" {
            self.keys = call.args.first();
        } else if call.method == "with_absolute_axis" {
            self.axes.push(&call.args[0]);
        }
        visit::visit_expr_method_call(self, call);
    }
}

#[derive(Default)]
struct Driver {
    methods: HashMap<String, syn::ImplItemFn>,
    model: Option<syn::ItemFn>,
}

fn drivers(root: &Path) -> HashMap<String, Driver> {
    println!("cargo:rerun-if-changed={}", root.display());
    let mut drivers = HashMap::<String, Driver>::new();
    for entry in fs::read_dir(root).unwrap() {
        let path = entry.unwrap().path();
        if path.extension().is_none_or(|ext| ext != "rs") { continue; }
        let items = module(&path);
        let model = items.iter().find_map(|item| match item {
            Item::Fn(f) if f.sig.output == syn::parse_quote!(-> Vec<Capability>) => Some(f.clone()),
            _ => None,
        });
        for item in items {
            let Item::Impl(driver) = item else { continue };
            let syn::Type::Path(ty) = *driver.self_ty else { continue };
            let name = ty.path.segments.last().unwrap().ident.to_string();
            let entry = drivers.entry(name).or_default();
            for item in driver.items {
                if let ImplItem::Fn(method) = item {
                    if method.sig.ident == "create_virtual_device" {
                        entry.model = model.clone();
                    }
                    entry.methods.insert(method.sig.ident.to_string(), method);
                }
            }
        }
    }
    drivers
}

fn main() {
    let drivers = drivers(Path::new("src/input/target"));
    let factory = &drivers["TargetDevice"].methods["from_type_id"].block;
    let Some(Stmt::Expr(Expr::Match(dispatch), _)) = factory.stmts.last() else {
        panic!("Expected a target factory match");
    };
    let models = dispatch.arms.iter().filter_map(|arm| {
        let mut calls = Calls::default();
        calls.visit_expr(&arm.body);
        let driver = calls.constructors.iter().filter_map(|ty| drivers.get(ty))
            .find(|driver| driver.methods.contains_key("get_capabilities"))?;
        let pat = &arm.pat;
        let methods = &driver.methods;
        let body = &methods["get_capabilities"].block;
        if !methods.contains_key("get_abs_info") {
            // Only static declarations can be evaluated without a live target.
            let [Stmt::Expr(Expr::Call(result), _)] = body.stmts.as_slice() else { return None };
            if !matches!(result.args.first(), Some(Expr::Macro(_))) { return None; }
            return Some(quote!(#pat => (|| -> Result<Vec<Capability>, InputError> #body)().unwrap(),));
        }

        // Replay the evdev setup up to the builder. Use the actual keys and axes passed to it.
        let setup = &methods["create_virtual_device"];
        let args = &setup.sig.inputs;
        let axes = &methods["get_abs_info"].block;
        let mut calls = Calls::default();
        let end = setup.block.stmts.iter().position(|stmt| {
            calls.visit_stmt(stmt);
            calls.keys.is_some()
        }).expect("Missing evdev keys");
        let init = &setup.block.stmts[..end];
        let keys = calls.keys.unwrap();
        let abs = calls.axes;
        let model = driver.model.as_ref().expect("Missing evdev capability provider");
        let provider = &model.sig.ident;
        Some(quote! {
            #pat => {
                #model
                #[allow(unused_variables)]
                fn supported(#args) -> Result<BTreeSet<(&'static str, u16)>, Box<dyn std::error::Error>> {
                    #(#init)*
                    Ok((#keys).iter().map(|key| ("KEY", key.code()))
                        .chain([#(("ABS", (#abs).code())),*]).collect())
                }
                let codes = supported(&#axes, id).unwrap();
                #provider(id).into_iter().filter(|cap| {
                    event_codes(cap).all(|code| codes.contains(&code))
                }).collect()
            },
        })
    });
    let events = module(Path::new("src/input/event/evdev.rs")).into_iter().filter(|item| {
        matches!(item, Item::Fn(f) if f.sig.ident == "event_type_from_capability" || f.sig.ident == "event_codes_from_capability")
    });
    let generated = quote! {
        #(#events)*
        fn capabilities(id: &str) -> Vec<Capability> {
            match id { #(#models)* _ => Vec::new() }
        }
    };
    fs::write(PathBuf::from(env::var_os("OUT_DIR").unwrap()).join("drivers.rs"), generated.to_string()).unwrap();
}
