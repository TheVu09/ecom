from rest_framework import serializers
from django.db import transaction
from .models import Order, OrderItem

class OrderItemSerializer(serializers.ModelSerializer):
    class Meta:
        model = OrderItem
        fields = ['product', 'quantity']
        
class OrderSerializer(serializers.ModelSerializer):
    items = OrderItemSerializer(many=True)
    
    class Meta:
        model = Order
        fields = ['id', 'user', 'total_price', 'items', 'created_at']
        read_only_fields = ['user']
        
    @transaction.atomic
    def create(self, validated_data):
        items_data = validated_data.pop('items')
        order = Order.objects.create(**validated_data)
        
        total = 0
        for item in items_data:
            product = item['product']
            quantity = item['quantity']

            if product.stock < quantity:
                raise serializers.ValidationError(f"Product '{product.name}' is out of stock")

            product.stock -= quantity
            product.save()
            
            OrderItem.objects.create(order = order, product = product, quantity = quantity)
            
            total += product.price * quantity
            
        order.total_price = total
        order.save()
        
        return order