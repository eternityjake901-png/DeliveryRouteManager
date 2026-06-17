/**
 * Delivery Route Manager - Core Application Script
 */

// --- Configuration & State ---
const DB_NAME = 'DeliveryRouteDB';
const DB_VERSION = 1;
const STORES = {
    CUSTOMERS: 'customers',
    ROUTES: 'routes',
    SETTINGS: 'settings'
};

let db;
let map;
let markers = {};
let currentPosition = null;
let isTracking = false;
let routePoints = [];
let activePolyline = null;
let watchId = null;

// --- Initialization ---
document.addEventListener('DOMContentLoaded', async () => {
    await initDB();
    initMap();
    initEventListeners();
    loadCustomers();
    updateTrackingUI();
});

// --- Database Operations ---
function initDB() {
    return new Promise((resolve, reject) => {
        const request = indexedDB.open(DB_NAME, DB_VERSION);

        request.onupgradeneeded = (event) => {
            const db = event.target.result;
            if (!db.objectStoreNames.contains(STORES.CUSTOMERS)) {
                db.createObjectStore(STORES.CUSTOMERS, { keyPath: 'id', autoIncrement: true });
            }
            if (!db.objectStoreNames.contains(STORES.ROUTES)) {
                db.createObjectStore(STORES.ROUTES, { keyPath: 'id', autoIncrement: true });
            }
            if (!db.objectStoreNames.contains(STORES.SETTINGS)) {
                db.createObjectStore(STORES.SETTINGS, { keyPath: 'key' });
            }
        };

        request.onsuccess = (event) => {
            db = event.target.result;
            resolve(db);
        };

        request.onerror = (event) => {
            showToast('Database error: ' + event.target.error);
            reject(event.target.error);
        };
    });
}

async function saveData(storeName, data) {
    return new Promise((resolve, reject) => {
        const transaction = db.transaction([storeName], 'readwrite');
        const store = transaction.objectStore(storeName);
        const request = store.put(data);
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
    });
}

async function getAllData(storeName) {
    return new Promise((resolve, reject) => {
        const transaction = db.transaction([storeName], 'readonly');
        const store = transaction.objectStore(storeName);
        const request = store.getAll();
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
    });
}

async function deleteData(storeName, id) {
    return new Promise((resolve, reject) => {
        const transaction = db.transaction([storeName], 'readwrite');
        const store = transaction.objectStore(storeName);
        const request = store.delete(id);
        request.onsuccess = () => resolve();
        request.onerror = () => reject(request.error);
    });
}

// --- Map Logic ---
function initMap() {
    // Default to a central location if GPS not available
    map = L.map('map', {
        zoomControl: false,
        attributionControl: false
    }).setView([16.8661, 96.1951], 13); // Default Yangon

    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
        maxZoom: 19
    }).addTo(map);

    // Add attribution at the bottom right
    L.control.attribution({ position: 'bottomright' }).addTo(map);

    // Try to get current location immediately
    getCurrentLocation();

    // Map click to pick location
    map.on('click', (e) => {
        if (document.body.classList.contains('picking-location')) {
            const { lat, lng } = e.latlng;
            setPickedLocation(lat, lng);
            document.body.classList.remove('picking-location');
            showToast('Location picked');
        }
    });
}

function getCurrentLocation() {
    if (!navigator.geolocation) {
        showToast('Geolocation not supported');
        return;
    }

    navigator.geolocation.getCurrentPosition(
        (position) => {
            const { latitude, longitude } = position.coords;
            currentPosition = [latitude, longitude];
            map.setView(currentPosition, 15);
            
            // Update or create self marker
            if (markers.self) {
                markers.self.setLatLng(currentPosition);
            } else {
                markers.self = L.marker(currentPosition, {
                    icon: L.divIcon({
                        className: 'current-location-marker',
                        html: '<i class="fas fa-circle" style="color: #2563eb; font-size: 14px; border: 2px solid white; border-radius: 50%;"></i>',
                        iconSize: [14, 14]
                    })
                }).addTo(map);
            }
        },
        (error) => {
            showToast('Error getting location: ' + error.message);
        },
        { enableHighAccuracy: true }
    );
}

// --- UI Logic ---
function initEventListeners() {
    // Nav Switching
    document.querySelectorAll('.nav-item').forEach(item => {
        item.addEventListener('click', () => {
            const viewId = item.getAttribute('data-view');
            switchView(viewId);
            
            document.querySelectorAll('.nav-item').forEach(btn => btn.classList.remove('active'));
            item.classList.add('active');
        });
    });

    // Search Toggle
    document.getElementById('search-toggle').addEventListener('click', () => {
        const container = document.getElementById('search-container');
        container.classList.toggle('hidden');
        if (!container.classList.contains('hidden')) {
            document.getElementById('customer-search').focus();
        }
    });

    // Search Input
    document.getElementById('customer-search').addEventListener('input', (e) => {
        const query = e.target.value.toLowerCase();
        filterCustomers(query);
    });

    // Customer Modal
    document.getElementById('add-customer-btn').addEventListener('click', () => {
        openCustomerModal();
    });

    document.querySelector('.close-modal').addEventListener('click', () => {
        closeModal('customer-modal');
    });

    document.getElementById('customer-form').addEventListener('submit', handleCustomerSubmit);

    // Location Buttons in Modal
    document.getElementById('pick-current-loc').addEventListener('click', () => {
        if (currentPosition) {
            setPickedLocation(currentPosition[0], currentPosition[1]);
        } else {
            showToast('Waiting for GPS...');
            getCurrentLocation();
        }
    });

    document.getElementById('pick-map-loc').addEventListener('click', () => {
        closeModal('customer-modal');
        document.body.classList.add('picking-location');
        showToast('Tap on map to pick location');
        switchView('map-view');
    });

    // Map Controls
    document.getElementById('current-location-btn').addEventListener('click', getCurrentLocation);
    document.getElementById('tracking-btn').addEventListener('click', toggleTracking);

    // Photo Buttons
    document.getElementById('take-photo').addEventListener('click', () => {
        document.getElementById('photo-input').setAttribute('capture', 'environment');
        document.getElementById('photo-input').click();
    });

    document.getElementById('upload-photo').addEventListener('click', () => {
        document.getElementById('photo-input').removeAttribute('capture');
        document.getElementById('photo-input').click();
    });

    document.getElementById('photo-input').addEventListener('change', handlePhotoUpload);

    // Settings
    document.getElementById('export-data-btn').addEventListener('click', exportBackup);
    document.getElementById('import-data-btn').addEventListener('click', () => {
        document.getElementById('import-file').click();
    });
    document.getElementById('import-file').addEventListener('change', importBackup);
    
    document.getElementById('delete-customer-btn').addEventListener('click', handleDeleteCustomer);
}

function switchView(viewId) {
    document.querySelectorAll('.view').forEach(view => view.classList.add('hidden'));
    if (viewId !== 'map-view') {
        document.getElementById(viewId).classList.remove('hidden');
    }
}

function openCustomerModal(customer = null) {
    const modal = document.getElementById('customer-modal');
    const form = document.getElementById('customer-form');
    const title = document.getElementById('modal-title');
    const deleteBtn = document.getElementById('delete-customer-btn');

    form.reset();
    document.getElementById('customer-id').value = '';
    document.getElementById('location-display').textContent = 'No location set';
    document.getElementById('cust-lat').value = '';
    document.getElementById('cust-lng').value = '';
    document.getElementById('photo-preview').innerHTML = '';
    document.getElementById('photo-preview').classList.add('hidden');
    document.getElementById('cust-photo').value = '';

    if (customer) {
        title.textContent = 'Edit Customer';
        document.getElementById('customer-id').value = customer.id;
        document.getElementById('cust-name').value = customer.name;
        document.getElementById('cust-phone').value = customer.phone || '';
        document.getElementById('cust-address').value = customer.address || '';
        document.getElementById('cust-notes').value = customer.notes || '';
        
        if (customer.lat && customer.lng) {
            setPickedLocation(customer.lat, customer.lng);
        }
        
        if (customer.photo) {
            displayPhotoPreview(customer.photo);
            document.getElementById('cust-photo').value = customer.photo;
        }
        
        deleteBtn.classList.remove('hidden');
    } else {
        title.textContent = 'Add Customer';
        deleteBtn.classList.add('hidden');
    }

    modal.classList.remove('hidden');
}

function closeModal(id) {
    document.getElementById(id).classList.add('hidden');
}

function setPickedLocation(lat, lng) {
    document.getElementById('cust-lat').value = lat;
    document.getElementById('cust-lng').value = lng;
    document.getElementById('location-display').textContent = `Lat: ${lat.toFixed(5)}, Lng: ${lng.toFixed(5)}`;
    
    // If modal was closed for picking, reopen it
    if (document.getElementById('customer-modal').classList.contains('hidden')) {
        document.getElementById('customer-modal').classList.remove('hidden');
    }
}

// --- Customer Management ---
async function handleCustomerSubmit(e) {
    e.preventDefault();
    
    const customer = {
        name: document.getElementById('cust-name').value,
        phone: document.getElementById('cust-phone').value,
        address: document.getElementById('cust-address').value,
        notes: document.getElementById('cust-notes').value,
        lat: parseFloat(document.getElementById('cust-lat').value) || null,
        lng: parseFloat(document.getElementById('cust-lng').value) || null,
        photo: document.getElementById('cust-photo').value,
        updatedAt: new Date().toISOString()
    };

    const id = document.getElementById('customer-id').value;
    if (id) {
        customer.id = parseInt(id);
    } else {
        customer.createdAt = new Date().toISOString();
    }

    try {
        await saveData(STORES.CUSTOMERS, customer);
        showToast('Customer saved');
        closeModal('customer-modal');
        loadCustomers();
    } catch (err) {
        showToast('Error saving: ' + err.message);
    }
}

async function loadCustomers() {
    const customers = await getAllData(STORES.CUSTOMERS);
    renderCustomerList(customers);
    updateMapMarkers(customers);
}

function renderCustomerList(customers) {
    const list = document.getElementById('customer-list');
    list.innerHTML = '';

    if (customers.length === 0) {
        list.innerHTML = '<div class="empty-state">No customers saved yet.</div>';
        return;
    }

    customers.sort((a, b) => a.name.localeCompare(b.name)).forEach(cust => {
        const card = document.createElement('div');
        card.className = 'card';
        
        let distanceText = '';
        if (currentPosition && cust.lat && cust.lng) {
            const dist = map.distance(currentPosition, [cust.lat, cust.lng]);
            distanceText = dist > 1000 ? `${(dist/1000).toFixed(1)} km` : `${Math.round(dist)} m`;
        }

        card.innerHTML = `
            <div class="card-header">
                <div>
                    <div class="card-title">${cust.name}</div>
                    <div class="card-subtitle">${cust.phone || 'No phone'}</div>
                </div>
                ${distanceText ? `<span class="distance-tag">${distanceText}</span>` : ''}
            </div>
            <div class="card-content">
                ${cust.address ? `<p><i class="fas fa-map-marker-alt"></i> ${cust.address}</p>` : ''}
            </div>
            <div class="card-actions">
                <button class="btn-small edit-cust" data-id="${cust.id}"><i class="fas fa-edit"></i> Edit</button>
                ${cust.lat ? `<button class="btn-small show-on-map" data-id="${cust.id}"><i class="fas fa-map"></i> Map</button>` : ''}
                ${cust.phone ? `<a href="tel:${cust.phone}" class="btn-small"><i class="fas fa-phone"></i> Call</a>` : ''}
                ${cust.lat ? `<button class="btn-small navigate-btn" data-lat="${cust.lat}" data-lng="${cust.lng}"><i class="fas fa-directions"></i> Nav</button>` : ''}
            </div>
        `;
        
        card.querySelector('.edit-cust').addEventListener('click', () => openCustomerModal(cust));
        if (cust.lat) {
            card.querySelector('.show-on-map').addEventListener('click', () => {
                switchView('map-view');
                document.querySelector('[data-view="map-view"]').classList.add('active');
                document.querySelector('[data-view="customers-view"]').classList.remove('active');
                map.setView([cust.lat, cust.lng], 17);
                markers[cust.id].openPopup();
            });
            card.querySelector('.navigate-btn').addEventListener('click', () => openNavigation(cust.lat, cust.lng));
        }
        
        list.appendChild(card);
    });
}

function updateMapMarkers(customers) {
    // Clear existing markers except self
    Object.keys(markers).forEach(id => {
        if (id !== 'self') {
            map.removeLayer(markers[id]);
            delete markers[id];
        }
    });

    customers.forEach(cust => {
        if (cust.lat && cust.lng) {
            const marker = L.marker([cust.lat, cust.lng]).addTo(map);
            
            const popupContent = `
                <div class="popup-content">
                    <h4>${cust.name}</h4>
                    <p>${cust.address || ''}</p>
                    <div class="popup-actions">
                        <button class="btn-small" onclick="openNavigation(${cust.lat}, ${cust.lng})">Navigate</button>
                        <button class="btn-small" onclick="editCustomerFromMap(${cust.id})">Details</button>
                    </div>
                </div>
            `;
            
            marker.bindPopup(popupContent);
            markers[cust.id] = marker;
        }
    });
}

// Global helper for popup buttons
window.editCustomerFromMap = async (id) => {
    const customers = await getAllData(STORES.CUSTOMERS);
    const customer = customers.find(c => c.id === id);
    if (customer) openCustomerModal(customer);
};

window.openNavigation = (lat, lng) => {
    // Open in Google Maps or system maps
    const url = `https://www.google.com/maps/dir/?api=1&destination=${lat},${lng}`;
    window.open(url, '_blank');
};

function filterCustomers(query) {
    const cards = document.querySelectorAll('#customer-list .card');
    cards.forEach(card => {
        const text = card.textContent.toLowerCase();
        if (text.includes(query)) {
            card.classList.remove('hidden');
        } else {
            card.classList.add('hidden');
        }
    });
}

async function handleDeleteCustomer() {
    const id = parseInt(document.getElementById('customer-id').value);
    if (id && confirm('Are you sure you want to delete this customer?')) {
        await deleteData(STORES.CUSTOMERS, id);
        showToast('Customer deleted');
        closeModal('customer-modal');
        loadCustomers();
    }
}

// --- Route Tracking ---
function toggleTracking() {
    if (isTracking) {
        stopTracking();
    } else {
        startTracking();
    }
}

function startTracking() {
    if (!navigator.geolocation) {
        showToast('Geolocation not supported');
        return;
    }

    isTracking = true;
    routePoints = [];
    updateTrackingUI();
    showToast('Route tracking started');

    // Add start marker
    if (currentPosition) {
        routePoints.push(currentPosition);
    }

    watchId = navigator.geolocation.watchPosition(
        (position) => {
            const { latitude, longitude } = position.coords;
            const newPoint = [latitude, longitude];
            currentPosition = newPoint;
            
            // Only add point if it's different enough from the last point
            if (routePoints.length === 0 || map.distance(routePoints[routePoints.length - 1], newPoint) > 10) {
                routePoints.push(newPoint);
                updateRouteLine();
            }
            
            // Update self marker
            if (markers.self) {
                markers.self.setLatLng(newPoint);
            }
        },
        (error) => {
            showToast('Tracking error: ' + error.message);
            stopTracking();
        },
        { enableHighAccuracy: true, distanceFilter: 10 }
    );
}

async function stopTracking() {
    isTracking = false;
    if (watchId) {
        navigator.geolocation.clearWatch(watchId);
        watchId = null;
    }
    
    updateTrackingUI();
    
    if (routePoints.length > 1) {
        const route = {
            points: routePoints,
            startTime: new Date(Date.now() - (routePoints.length * 5000)).toISOString(), // Estimated
            endTime: new Date().toISOString(),
            distance: calculateRouteDistance(routePoints)
        };
        
        await saveData(STORES.ROUTES, route);
        showToast('Route saved to history');
        loadHistory();
    } else {
        showToast('Route too short to save');
    }
    
    if (activePolyline) {
        map.removeLayer(activePolyline);
        activePolyline = null;
    }
    routePoints = [];
}

function updateTrackingUI() {
    const btn = document.getElementById('tracking-btn');
    if (isTracking) {
        btn.classList.add('active');
        btn.innerHTML = '<i class="fas fa-stop"></i>';
    } else {
        btn.classList.remove('active');
        btn.innerHTML = '<i class="fas fa-route"></i>';
    }
}

function updateRouteLine() {
    if (activePolyline) {
        activePolyline.setLatLngs(routePoints);
    } else {
        activePolyline = L.polyline(routePoints, { color: 'red', weight: 4 }).addTo(map);
    }
}

function calculateRouteDistance(points) {
    let total = 0;
    for (let i = 0; i < points.length - 1; i++) {
        total += map.distance(points[i], points[i+1]);
    }
    return total;
}

async function loadHistory() {
    const routes = await getAllData(STORES.ROUTES);
    const list = document.getElementById('history-list');
    list.innerHTML = '';

    if (routes.length === 0) {
        list.innerHTML = '<div class="empty-state">No route history yet.</div>';
        return;
    }

    routes.reverse().forEach(route => {
        const card = document.createElement('div');
        card.className = 'card';
        
        const date = new Date(route.endTime).toLocaleDateString();
        const time = new Date(route.endTime).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
        const dist = route.distance > 1000 ? `${(route.distance/1000).toFixed(2)} km` : `${Math.round(route.distance)} m`;

        card.innerHTML = `
            <div class="card-header">
                <div>
                    <div class="card-title">Route on ${date}</div>
                    <div class="card-subtitle">${time} • ${dist}</div>
                </div>
            </div>
            <div class="card-actions">
                <button class="btn-small view-route" data-id="${route.id}"><i class="fas fa-eye"></i> View on Map</button>
                <button class="btn-small delete-route" data-id="${route.id}"><i class="fas fa-trash"></i></button>
            </div>
        `;
        
        card.querySelector('.view-route').addEventListener('click', () => {
            if (activePolyline) map.removeLayer(activePolyline);
            activePolyline = L.polyline(route.points, { color: 'blue', weight: 4 }).addTo(map);
            map.fitBounds(activePolyline.getBounds());
            switchView('map-view');
            document.querySelector('[data-view="map-view"]').classList.add('active');
            document.querySelector('[data-view="history-view"]').classList.remove('active');
            showToast('Showing historical route');
        });

        card.querySelector('.delete-route').addEventListener('click', async () => {
            if (confirm('Delete this route?')) {
                await deleteData(STORES.ROUTES, route.id);
                loadHistory();
            }
        });

        list.appendChild(card);
    });
}

// --- Photo Handling ---
function handlePhotoUpload(e) {
    const file = e.target.files[0];
    if (!file) return;

    const reader = new FileReader();
    reader.onload = (event) => {
        const base64 = event.target.result;
        // Basic compression could be added here
        document.getElementById('cust-photo').value = base64;
        displayPhotoPreview(base64);
    };
    reader.readAsDataURL(file);
}

function displayPhotoPreview(base64) {
    const preview = document.getElementById('photo-preview');
    preview.innerHTML = `<img src="${base64}" alt="Preview">`;
    preview.classList.remove('hidden');
}

// --- Backup & Restore ---
async function exportBackup() {
    const data = {
        customers: await getAllData(STORES.CUSTOMERS),
        routes: await getAllData(STORES.ROUTES),
        exportDate: new Date().toISOString()
    };

    const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `delivery-route-backup-${new Date().toISOString().split('T')[0]}.json`;
    a.click();
    URL.revokeObjectURL(url);
    showToast('Backup exported');
}

async function importBackup(e) {
    const file = e.target.files[0];
    if (!file) return;

    const reader = new FileReader();
    reader.onload = async (event) => {
        try {
            const data = JSON.parse(event.target.result);
            
            if (data.customers) {
                for (const cust of data.customers) {
                    delete cust.id; // Let IndexedDB assign new IDs
                    await saveData(STORES.CUSTOMERS, cust);
                }
            }
            
            if (data.routes) {
                for (const route of data.routes) {
                    delete route.id;
                    await saveData(STORES.ROUTES, route);
                }
            }
            
            showToast('Data imported successfully');
            loadCustomers();
            loadHistory();
        } catch (err) {
            showToast('Import failed: ' + err.message);
        }
    };
    reader.readAsText(file);
}

// --- Utils ---
function showToast(message) {
    const toast = document.getElementById('toast');
    toast.textContent = message;
    toast.classList.remove('hidden');
    setTimeout(() => {
        toast.classList.add('hidden');
    }, 3000);
}
