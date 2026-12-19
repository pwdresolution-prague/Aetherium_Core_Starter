try {
  const modal = new AetheriumPaymentModal({
    stripePublishableKey: PK,
    onSuccess: () => sessionStorage.removeItem(CHECKOUT_KEY),
  })
  if (data.orderId) {
    await modal.openForVerifiedOrder({ orderId: data.orderId, students: data.students })
  } else {
    await modal.startFullFlow({ values: data.values, otpCode: '0000', students: data.students })
  }
} catch (err) {
  show('error', err.message || 'Nepodařilo se otevřít platební okno.')
  console.error(err)
}
