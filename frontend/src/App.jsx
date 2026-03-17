import { useEffect, useMemo, useState } from 'react'
import './App.css'

function decodeJwtPayload(token) {
    try {
        const payload = token.split('.')[1]
        const normalized = payload.replace(/-/g, '+').replace(/_/g, '/')
        const json = atob(normalized)
        return JSON.parse(json)
    } catch {
        return null
    }
}

function App() {
    const [baseUrl, setBaseUrl] = useState('')
    const [username, setUsername] = useState('')
    const [password, setPassword] = useState('')
    const [accessToken, setAccessToken] = useState(localStorage.getItem('access_token') || '')
    const [refreshToken, setRefreshToken] = useState(localStorage.getItem('refresh_token') || '')
    const [activeCategory, setActiveCategory] = useState('all')
    const [products, setProducts] = useState([])
    const [categories, setCategories] = useState([])
    const [orders, setOrders] = useState([])
    const [canAccessOrders, setCanAccessOrders] = useState(true)
    const [cartItems, setCartItems] = useState([])
    const [loading, setLoading] = useState(false)
    const [message, setMessage] = useState('')
    const [debugAuth, setDebugAuth] = useState({
        method: '-',
        url: '-',
        authHeader: '-',
        contentType: '-',
        bodyPreview: '-',
        time: '-',
    })
    const [categoryName, setCategoryName] = useState('')
    const [editingCategoryId, setEditingCategoryId] = useState(null)
    const [productForm, setProductForm] = useState({
        id: null,
        name: '',
        price: '',
        stock: '',
        category: '',
    })

    const resolveUrl = (nextPath) => {
        if (!baseUrl.trim()) return nextPath
        return `${baseUrl.replace(/\/$/, '')}${nextPath}`
    }

    const userId = useMemo(() => {
        const payload = decodeJwtPayload(accessToken)
        return payload?.user_id || payload?.id || null
    }, [accessToken])

    const categoryMap = useMemo(() => {
        return categories.reduce((acc, category) => {
            acc[category.id] = category.name
            return acc
        }, {})
    }, [categories])

    const filteredProducts = useMemo(() => {
        if (activeCategory === 'all') return products
        return products.filter((product) => product.category === Number(activeCategory))
    }, [products, activeCategory])

    const cartDisplay = useMemo(() => {
        return cartItems
            .map((item) => {
                const product = products.find((p) => p.id === item.product)
                if (!product) return null

                return {
                    ...item,
                    name: product.name,
                    price: Number(product.price),
                    stock: Number(product.stock),
                    subtotal: Number(product.price) * item.quantity,
                }
            })
            .filter(Boolean)
    }, [cartItems, products])

    const cartTotal = useMemo(() => {
        return cartDisplay.reduce((sum, item) => sum + item.subtotal, 0)
    }, [cartDisplay])

    const myOrders = useMemo(() => {
        if (!userId) return []
        return orders.filter((order) => order.user === userId)
    }, [orders, userId])

    const saveTokens = (access, refresh) => {
        if (access) {
            localStorage.setItem('access_token', access)
            setAccessToken(access)
        }
        if (refresh) {
            localStorage.setItem('refresh_token', refresh)
            setRefreshToken(refresh)
        }
    }

    const clearTokens = () => {
        localStorage.removeItem('access_token')
        localStorage.removeItem('refresh_token')
        setAccessToken('')
        setRefreshToken('')
        setProducts([])
        setCategories([])
        setOrders([])
        setCartItems([])
        setMessage('Logged out.')
    }

    const updateDebugAuth = ({ method, path, headers, body }) => {
        const authHeader = headers?.Authorization || '(none)'
        let bodyPreview = '(empty)'
        if (typeof body === 'string' && body.trim()) {
            bodyPreview = body.length > 220 ? `${body.slice(0, 220)}...` : body
        } else if (body instanceof FormData) {
            bodyPreview = '[FormData]'
        }

        setDebugAuth({
            method,
            url: resolveUrl(path),
            authHeader,
            contentType: headers?.['Content-Type'] || '(none)',
            bodyPreview,
            time: new Date().toLocaleTimeString(),
        })
    }

    const resetCategoryForm = () => {
        setEditingCategoryId(null)
        setCategoryName('')
    }

    const resetProductForm = () => {
        setProductForm({
            id: null,
            name: '',
            price: '',
            stock: '',
            category: categories[0]?.id ? String(categories[0].id) : '',
        })
    }

    const refreshAccessToken = async () => {
        if (!refreshToken) return null

        try {
            const response = await fetch(resolveUrl('/api/token/refresh/'), {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                },
                body: JSON.stringify({ refresh: refreshToken }),
            })

            if (!response.ok) {
                clearTokens()
                return null
            }

            const data = await response.json()
            saveTokens(data.access, refreshToken)
            return data.access
        } catch {
            clearTokens()
            return null
        }
    }

    const apiRequest = async (path, options = {}, retry = true) => {
        const method = options.method || 'GET'
        const headers = {
            ...options.headers,
        }

        if (!(options.body instanceof FormData)) {
            headers['Content-Type'] = 'application/json'
        }

        if (options.auth !== false && accessToken) {
            headers.Authorization = `Bearer ${accessToken}`
        }

        updateDebugAuth({
            method,
            path,
            headers,
            body: options.body,
        })

        let response
        try {
            response = await fetch(resolveUrl(path), {
                ...options,
                method,
                headers,
            })
        } catch {
            throw new Error('Cannot connect to backend API. Start Django server at http://127.0.0.1:8080 or set Backend URL correctly.')
        }

        if (response.status === 401 && retry && options.auth !== false) {
            const refreshed = await refreshAccessToken()
            if (refreshed) {
                return apiRequest(path, options, false)
            }
        }

        const text = await response.text()
        let data = null

        if (text) {
            try {
                data = JSON.parse(text)
            } catch {
                data = text
            }
        }

        if (!response.ok) {
            const detail = typeof data === 'string' ? data : data?.detail || 'Request failed'
            throw new Error(detail)
        }

        return data
    }

    const loadStoreData = async () => {
        if (!accessToken) return

        setLoading(true)
        setMessage('Loading products...')

        try {
            const [categoryData, productData] = await Promise.all([
                apiRequest('/api/categories/'),
                apiRequest('/api/products/'),
            ])

            setCategories(Array.isArray(categoryData) ? categoryData : [])
            setProducts(Array.isArray(productData) ? productData : [])

            try {
                const orderData = await apiRequest('/api/orders/')
                setOrders(Array.isArray(orderData) ? orderData : [])
                setCanAccessOrders(true)
            } catch {
                setOrders([])
                setCanAccessOrders(false)
            }

            setMessage('Store is ready.')
        } catch (error) {
            setMessage(error.message)
        } finally {
            setLoading(false)
        }
    }

    useEffect(() => {
        loadStoreData()
    }, [accessToken])

    const handleLogin = async (event) => {
        event.preventDefault()
        setLoading(true)
        setMessage('Signing in...')

        try {
            const data = await apiRequest('/api/token/', {
                method: 'POST',
                body: JSON.stringify({ username, password }),
                auth: false,
            })

            saveTokens(data.access, data.refresh)
            setMessage('Signed in.')
        } catch (error) {
            setMessage(error.message)
        } finally {
            setLoading(false)
        }
    }

    const submitCategory = async (event) => {
        event.preventDefault()
        if (!categoryName.trim()) return

        setLoading(true)
        setMessage(editingCategoryId ? 'Updating category...' : 'Creating category...')
        try {
            if (editingCategoryId) {
                await apiRequest(`/api/categories/${editingCategoryId}/`, {
                    method: 'PATCH',
                    body: JSON.stringify({ name: categoryName.trim() }),
                })
                setMessage('Category updated.')
            } else {
                await apiRequest('/api/categories/', {
                    method: 'POST',
                    body: JSON.stringify({ name: categoryName.trim() }),
                })
                setMessage('Category created.')
            }
            resetCategoryForm()
            await loadStoreData()
        } catch (error) {
            setMessage(error.message)
        } finally {
            setLoading(false)
        }
    }

    const editCategory = (category) => {
        setEditingCategoryId(category.id)
        setCategoryName(category.name)
    }

    const removeCategory = async (categoryId) => {
        setLoading(true)
        setMessage('Deleting category...')
        try {
            await apiRequest(`/api/categories/${categoryId}/`, { method: 'DELETE' })
            if (editingCategoryId === categoryId) {
                resetCategoryForm()
            }
            setMessage('Category deleted.')
            await loadStoreData()
        } catch (error) {
            setMessage(error.message)
        } finally {
            setLoading(false)
        }
    }

    const submitProduct = async (event) => {
        event.preventDefault()

        if (!productForm.name.trim() || !productForm.category) {
            setMessage('Product name and category are required.')
            return
        }

        const payload = {
            name: productForm.name.trim(),
            price: Number(productForm.price),
            stock: Number(productForm.stock),
            category: Number(productForm.category),
        }

        if (Number.isNaN(payload.price) || Number.isNaN(payload.stock)) {
            setMessage('Price and stock must be valid numbers.')
            return
        }

        setLoading(true)
        setMessage(productForm.id ? 'Updating product...' : 'Creating product...')
        try {
            if (productForm.id) {
                await apiRequest(`/api/products/${productForm.id}/`, {
                    method: 'PATCH',
                    body: JSON.stringify(payload),
                })
                setMessage('Product updated.')
            } else {
                await apiRequest('/api/products/', {
                    method: 'POST',
                    body: JSON.stringify(payload),
                })
                setMessage('Product created.')
            }
            resetProductForm()
            await loadStoreData()
        } catch (error) {
            setMessage(error.message)
        } finally {
            setLoading(false)
        }
    }

    const editProduct = (product) => {
        setProductForm({
            id: product.id,
            name: product.name,
            price: String(product.price),
            stock: String(product.stock),
            category: String(product.category),
        })
    }

    const removeProduct = async (productId) => {
        setLoading(true)
        setMessage('Deleting product...')
        try {
            await apiRequest(`/api/products/${productId}/`, { method: 'DELETE' })
            if (productForm.id === productId) {
                resetProductForm()
            }
            setMessage('Product deleted.')
            await loadStoreData()
        } catch (error) {
            setMessage(error.message)
        } finally {
            setLoading(false)
        }
    }

    const addToCart = (productId) => {
        const product = products.find((p) => p.id === productId)
        if (!product || Number(product.stock) <= 0) {
            setMessage('Product is out of stock.')
            return
        }

        setCartItems((prev) => {
            const found = prev.find((item) => item.product === productId)
            if (!found) {
                return [...prev, { product: productId, quantity: 1 }]
            }

            const nextQuantity = Math.min(found.quantity + 1, Number(product.stock))
            return prev.map((item) =>
                item.product === productId ? { ...item, quantity: nextQuantity } : item,
            )
        })
    }

    const updateCartQuantity = (productId, quantity) => {
        if (quantity < 1) {
            setCartItems((prev) => prev.filter((item) => item.product !== productId))
            return
        }

        const product = products.find((p) => p.id === productId)
        if (!product) return

        const capped = Math.min(quantity, Number(product.stock))
        setCartItems((prev) =>
            prev.map((item) => (item.product === productId ? { ...item, quantity: capped } : item)),
        )
    }

    const createOrder = async () => {
        if (!userId) {
            setMessage('Cannot determine current user from token.')
            return
        }

        if (!cartItems.length) {
            setMessage('Your cart is empty.')
            return
        }

        setLoading(true)
        setMessage('Creating order...')

        try {
            await apiRequest('/api/orders/', {
                method: 'POST',
                body: JSON.stringify({
                    user: userId,
                    items: cartItems.map((item) => ({
                        product: item.product,
                        quantity: item.quantity,
                    })),
                }),
            })

            setCartItems([])
            setMessage('Order created successfully.')
            await loadStoreData()
        } catch (error) {
            setMessage(error.message)
        } finally {
            setLoading(false)
        }
    }

    const numberFormat = (value) => {
        return new Intl.NumberFormat('en-US', {
            style: 'currency',
            currency: 'USD',
            maximumFractionDigits: 0,
        }).format(value)
    }

    if (!accessToken) {
        return (
            <main className="shell">
                <header className="headline">
                    <p className="kicker">Ecommerce storefront</p>
                    <h1>Sign in to shop</h1>
                    <p>Use your Django account to load products from the backend API.</p>
                </header>

                <form className="card auth-card" onSubmit={handleLogin}>
                    <label>
                        Backend URL (optional)
                        <input
                            value={baseUrl}
                            onChange={(event) => setBaseUrl(event.target.value)}
                            placeholder="http://127.0.0.1:8080"
                        />
                    </label>
                    <label>
                        Username
                        <input
                            value={username}
                            onChange={(event) => setUsername(event.target.value)}
                            placeholder="admin"
                            required
                        />
                    </label>
                    <label>
                        Password
                        <input
                            type="password"
                            value={password}
                            onChange={(event) => setPassword(event.target.value)}
                            placeholder="Your password"
                            required
                        />
                    </label>
                    <button type="submit" disabled={loading}>
                        {loading ? 'Signing in...' : 'Sign in with JWT'}
                    </button>
                    <p className="status-line">{message || 'Enter credentials to continue.'}</p>
                </form>
            </main>
        )
    }

    return (
        <main className="shell">
            <header className="headline">
                <p className="kicker">Ecommerce storefront</p>
                <h1>Fresh Picks Market</h1>
                <p>Browse products, add to cart, and place orders through your Django API.</p>
                <div className="row">
                    <button type="button" className="ghost" onClick={loadStoreData} disabled={loading}>
                        Refresh data
                    </button>
                    <button type="button" className="ghost" onClick={clearTokens}>
                        Logout
                    </button>
                </div>
                <p className="status-line">{message || 'Ready'}</p>
            </header>

            <section className="layout">
                <article className="card shop-card">
                    <div className="shop-top">
                        <h2>Products</h2>
                        <select value={activeCategory} onChange={(event) => setActiveCategory(event.target.value)}>
                            <option value="all">All categories</option>
                            {categories.map((category) => (
                                <option key={category.id} value={category.id}>
                                    {category.name}
                                </option>
                            ))}
                        </select>
                    </div>

                    <div className="product-grid">
                        {filteredProducts.map((product) => (
                            <div className="product-card" key={product.id}>
                                <p className="category-pill">{categoryMap[product.category] || 'Uncategorized'}</p>
                                <h3>{product.name}</h3>
                                <p className="price">{numberFormat(Number(product.price))}</p>
                                <p className="stock">Stock: {product.stock}</p>
                                <button
                                    type="button"
                                    onClick={() => addToCart(product.id)}
                                    disabled={Number(product.stock) <= 0}
                                >
                                    {Number(product.stock) <= 0 ? 'Out of stock' : 'Add to cart'}
                                </button>
                            </div>
                        ))}
                    </div>
                </article>

                <aside className="card cart-card">
                    <h2>Your cart</h2>
                    {!cartDisplay.length && <p className="muted">No products in cart.</p>}

                    {cartDisplay.map((item) => (
                        <div className="cart-row" key={item.product}>
                            <div>
                                <strong>{item.name}</strong>
                                <p className="muted">{numberFormat(item.price)} each</p>
                            </div>
                            <div className="qty-box">
                                <button type="button" onClick={() => updateCartQuantity(item.product, item.quantity - 1)}>
                                    -
                                </button>
                                <span>{item.quantity}</span>
                                <button type="button" onClick={() => updateCartQuantity(item.product, item.quantity + 1)}>
                                    +
                                </button>
                            </div>
                        </div>
                    ))}

                    <div className="cart-total">
                        <span>Total</span>
                        <strong>{numberFormat(cartTotal)}</strong>
                    </div>

                    <button type="button" onClick={createOrder} disabled={!cartDisplay.length || loading}>
                        {loading ? 'Processing...' : 'Place order'}
                    </button>
                </aside>
            </section>

            {canAccessOrders && (
                <section className="card">
                    <h2>My orders</h2>
                    {!myOrders.length && <p className="muted">No orders yet.</p>}
                    <div className="order-list">
                        {myOrders.map((order) => (
                            <div className="order-item" key={order.id}>
                                <div>
                                    <strong>Order #{order.id}</strong>
                                    <p className="muted">Created: {new Date(order.created_at).toLocaleString()}</p>
                                </div>
                                <strong>{numberFormat(Number(order.total_price || 0))}</strong>
                            </div>
                        ))}
                    </div>
                </section>
            )}

            <section className="card debug-card">
                <h2>Debug Auth</h2>
                <p className="muted">Inspect the latest API request and Authorization header.</p>
                <div className="debug-grid">
                    <p><strong>Time:</strong> {debugAuth.time}</p>
                    <p><strong>Method:</strong> {debugAuth.method}</p>
                    <p><strong>URL:</strong> {debugAuth.url}</p>
                    <p><strong>Content-Type:</strong> {debugAuth.contentType}</p>
                    <p><strong>Authorization:</strong> {debugAuth.authHeader}</p>
                    <p>
                        <strong>Access token preview:</strong>{' '}
                        {accessToken ? `${accessToken.slice(0, 26)}...` : '(none)'}
                    </p>
                    <p>
                        <strong>Refresh token preview:</strong>{' '}
                        {refreshToken ? `${refreshToken.slice(0, 26)}...` : '(none)'}
                    </p>
                </div>
                <p className="debug-body"><strong>Body preview:</strong> {debugAuth.bodyPreview}</p>
            </section>

            <section className="layout admin-layout">
                <article className="card">
                    <h2>Category CRUD</h2>
                    <form onSubmit={submitCategory}>
                        <label>
                            Category name
                            <input
                                value={categoryName}
                                onChange={(event) => setCategoryName(event.target.value)}
                                placeholder="Example: Phones"
                                required
                            />
                        </label>
                        <div className="row">
                            <button type="submit" disabled={loading}>
                                {editingCategoryId ? 'Update category' : 'Add category'}
                            </button>
                            {editingCategoryId && (
                                <button type="button" className="ghost" onClick={resetCategoryForm}>
                                    Cancel edit
                                </button>
                            )}
                        </div>
                    </form>

                    <div className="crud-list">
                        {categories.map((category) => (
                            <div className="crud-item" key={category.id}>
                                <span>{category.name}</span>
                                <div className="row compact-row">
                                    <button type="button" className="ghost" onClick={() => editCategory(category)}>
                                        Edit
                                    </button>
                                    <button type="button" onClick={() => removeCategory(category.id)}>
                                        Delete
                                    </button>
                                </div>
                            </div>
                        ))}
                    </div>
                </article>

                <article className="card">
                    <h2>Product CRUD</h2>
                    <form onSubmit={submitProduct}>
                        <label>
                            Name
                            <input
                                value={productForm.name}
                                onChange={(event) => setProductForm((prev) => ({ ...prev, name: event.target.value }))}
                                placeholder="Product name"
                                required
                            />
                        </label>
                        <div className="row">
                            <label className="half-width">
                                Price
                                <input
                                    type="number"
                                    min="0"
                                    step="0.01"
                                    value={productForm.price}
                                    onChange={(event) => setProductForm((prev) => ({ ...prev, price: event.target.value }))}
                                    required
                                />
                            </label>
                            <label className="half-width">
                                Stock
                                <input
                                    type="number"
                                    min="0"
                                    value={productForm.stock}
                                    onChange={(event) => setProductForm((prev) => ({ ...prev, stock: event.target.value }))}
                                    required
                                />
                            </label>
                        </div>
                        <label>
                            Category
                            <select
                                value={productForm.category}
                                onChange={(event) => setProductForm((prev) => ({ ...prev, category: event.target.value }))}
                                required
                            >
                                <option value="">Select category</option>
                                {categories.map((category) => (
                                    <option key={category.id} value={category.id}>
                                        {category.name}
                                    </option>
                                ))}
                            </select>
                        </label>
                        <div className="row">
                            <button type="submit" disabled={loading}>
                                {productForm.id ? 'Update product' : 'Add product'}
                            </button>
                            {productForm.id && (
                                <button type="button" className="ghost" onClick={resetProductForm}>
                                    Cancel edit
                                </button>
                            )}
                        </div>
                    </form>

                    <div className="crud-list">
                        {products.map((product) => (
                            <div className="crud-item" key={product.id}>
                                <div>
                                    <strong>{product.name}</strong>
                                    <p className="muted">{numberFormat(Number(product.price))} | Stock: {product.stock}</p>
                                </div>
                                <div className="row compact-row">
                                    <button type="button" className="ghost" onClick={() => editProduct(product)}>
                                        Edit
                                    </button>
                                    <button type="button" onClick={() => removeProduct(product.id)}>
                                        Delete
                                    </button>
                                </div>
                            </div>
                        ))}
                    </div>
                </article>
            </section>
        </main>
    )
}

export default App
