import { useState } from 'react';
import { Link } from 'react-router-dom';
import { checkoutItem, returnItem } from '../api';

export default function StaffHome() {
  const [checkoutData, setCheckoutData] = useState({ catalogId: '', copyNo: '', cardNo: '' });
  const [returnStatus, setReturnStatus] = useState({ catalogId: '', copyNo: '' });
  
  const [message, setMessage] = useState({ text: '', type: '' }); // type: 'error' or 'success'

  const handleCheckout = async (e) => {
    e.preventDefault();
    setMessage({ text: 'Processing checkout...', type: '' });
    try {
      const res = await checkoutItem(checkoutData);
      setMessage({ text: res.message, type: 'success' });
      setCheckoutData({ catalogId: '', copyNo: '', cardNo: '' }); // clear form
    } catch (err) {
      setMessage({ text: err.message, type: 'error' });
    }
  };

  const handleReturn = async (e) => {
    e.preventDefault();
    setMessage({ text: 'Processing return...', type: '' });
    try {
      const res = await returnItem(returnStatus);
      const fineMsg = res.fine > 0 ? ` Note: A fine of $${Number(res.fine).toFixed(2)} was applied.` : ' No fine applied.';
      setMessage({ text: res.message + fineMsg, type: 'success' });
      setReturnStatus({ catalogId: '', copyNo: '' }); // clear form
    } catch (err) {
      setMessage({ text: err.message, type: 'error' });
    }
  };

  const handleChangeCheckout = (e) => setCheckoutData(p => ({ ...p, [e.target.name]: e.target.value }));
  const handleChangeReturn = (e) => setReturnStatus(p => ({ ...p, [e.target.name]: e.target.value }));

  return (
    <div className="container" style={{ padding: '20px' }}>
      <h2>Staff Dashboard</h2>
      <p><Link to="/staff/reports">Reports: overdue loans, most-borrowed titles, loans by genre →</Link></p>
      
      {message.text && (
        <div style={{ 
          padding: '10px', 
          marginBottom: '20px', 
          backgroundColor: message.type === 'error' ? '#ffe6e6' : '#e6ffe6',
          border: `1px solid ${message.type === 'error' ? 'red' : 'green'}`,
          borderRadius: '4px'
        }}>
          <strong>{message.type === 'error' ? 'Error: ' : 'Success: '}</strong> {message.text}
        </div>
      )}

      <div style={{ display: 'flex', gap: '40px', flexWrap: 'wrap' }}>
        
        {/* Checkout Form */}
        <div style={{ flex: '1', minWidth: '300px', padding: '20px', border: '1px solid #ccc', borderRadius: '5px' }}>
          <h3>Check Out Item</h3>
          <form onSubmit={handleCheckout} style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
            <label>
              Patron Card No:
              <input required type="number" name="cardNo" value={checkoutData.cardNo} onChange={handleChangeCheckout} style={{ width: '100%' }}/>
            </label>
            <label>
              Catalog ID:
              <input required type="number" name="catalogId" value={checkoutData.catalogId} onChange={handleChangeCheckout} style={{ width: '100%' }}/>
            </label>
            <label>
              Copy No:
              <input required type="number" name="copyNo" value={checkoutData.copyNo} onChange={handleChangeCheckout} style={{ width: '100%' }}/>
            </label>
            <button type="submit" style={{ marginTop: '10px' }}>Process Checkout</button>
          </form>
        </div>

        {/* Return Form */}
        <div style={{ flex: '1', minWidth: '300px', padding: '20px', border: '1px solid #ccc', borderRadius: '5px' }}>
          <h3>Return Item</h3>
          <form onSubmit={handleReturn} style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
            <label>
              Catalog ID:
              <input required type="number" name="catalogId" value={returnStatus.catalogId} onChange={handleChangeReturn} style={{ width: '100%' }}/>
            </label>
            <label>
              Copy No:
              <input required type="number" name="copyNo" value={returnStatus.copyNo} onChange={handleChangeReturn} style={{ width: '100%' }}/>
            </label>
            <button type="submit" style={{ marginTop: '10px' }}>Process Return</button>
          </form>
        </div>

      </div>
    </div>
  );
}